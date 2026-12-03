import {
  type AppliedInput,
  ContractError,
  type EffectiveEnvironment,
  type EffectiveScenario,
  type EnvironmentQuery,
  type Input,
  parseInput,
  parseScenario,
  type Region,
  type SeaDescription,
  type ShipRegions,
  STATE_HEADER,
  STATE_HEADER_LENGTH,
  STATE_VERSION,
  type StateLayout,
} from '@luovi/core'
import { standardGravity } from '@luovi/data'
import { bandPhases, buildSea, createEnvironmentQuery } from '@luovi/sim-ocean'
import type { WindSampler } from '@luovi/sim-rig'
import {
  type BlockSource,
  effectiveScenario as withDefaults,
  effectiveSeaBlock,
  effectiveWind,
  INPUT_VALUE,
  SCENARIO_SEA,
} from './effective.ts'
import { lengthsOf, runShip, setUpShip, type ShipSetup, type WorldShip } from './ship.ts'

/**
 * Everything needed to resume a simulation mid-run (GLOSSARY: Snapshot, ADR 0003): the effective scenario, which holds
 * every environment input applied so far, the tick and a copy of the state buffer, which holds every control's target
 * and current value.
 */
export interface Snapshot {
  readonly scenario: EffectiveScenario
  readonly tick: number
  readonly state: Float64Array
}

/** One loaded scenario: the integer tick, the state buffer, its ships and the environment the force modules query. */
export interface World {
  readonly tick: number
  readonly layout: StateLayout
  /** Live; the header (state version, tick, ship count), then every ship's regions, and step() advances it. */
  readonly state: Float64Array
  /** Live; what each tick computed from state and never feeds back, per ship as the layout places it. */
  readonly derived: Float64Array
  /** In the scenario's order, each with her regions and her load report. */
  readonly ships: readonly WorldShip[]
  /** A pure function of the effective environment, the tick and the points; a new one after an environment input. */
  readonly environment: EnvironmentQuery
  /** null: flat water. A new object after a sea input, so a renderer can tell by identity that it must upload again. */
  readonly sea: SeaDescription | null
  /**
   * Live within one sea; the band phases at the current tick by the one convention of bandPhases, what a renderer
   * uploads. A sea input replaces the array, since its component count may differ.
   */
  readonly phases: Float64Array
  /** The authored scenario after every environment input applied so far, with the data defaults filled in. */
  readonly effectiveScenario: EffectiveScenario
  /** Every input applied so far, in the order applied, each with the tick it was applied at: a recording's inputs. */
  readonly inputs: readonly AppliedInput[]
  /**
   * Validates an input and schedules it for the later of the tick it names and the next tick; returns it stamped with
   * that tick. Throws ContractError for an input the world refuses, which leaves the world as it was.
   */
  applyInput(input: Input): AppliedInput
  /**
   * Steps every ship one tick from the current one, in scenario order, then advances the tick, applies the inputs due
   * at it, forms the band phases and returns the inputs it applied.
   */
  step(): readonly AppliedInput[]
  /** The world as it stands, to resume from with resumeWorld; inputs scheduled for a later tick are not in it. */
  snapshot(): Snapshot
}

// A sea the schema accepts can still be one the build cannot make (a band variance that underflows); the build's
// RangeError is re-thrown as a contract error so the message names the block, as every other load error does.
const buildOrRefuse = (
  environment: EffectiveEnvironment,
  gravity: number,
  seed: number,
  source: BlockSource,
): SeaDescription | null => {
  const { sea, depth } = environment
  if (sea === undefined) return null
  try {
    return buildSea(sea, depth, gravity, seed)
  } catch (error) {
    if (error instanceof RangeError) throw new ContractError(source.contract, source.path, error.message)
    throw error
  }
}

/** The effective environment with one block replaced whole; null removes an optional block. */
const replaceBlock = (environment: EffectiveEnvironment, input: Extract<Input, { kind: 'environment' }>) => {
  const { sea, current, ...rest } = environment
  switch (input.block) {
    case 'sea':
      return {
        ...rest,
        ...(current === undefined ? {} : { current }),
        ...(input.value === null ? {} : { sea: effectiveSeaBlock(input.value, INPUT_VALUE) }),
      }
    case 'wind':
      return { ...environment, wind: effectiveWind(input.value) }
    case 'current':
      return {
        ...rest,
        ...(sea === undefined ? {} : { sea }),
        ...(input.value === null ? {} : { current: input.value }),
      }
  }
}

/** An input accepted and waiting for its tick, with what it will change already built so applying cannot fail. */
type Scheduled =
  | {
      readonly input: AppliedInput
      readonly kind: 'environment'
      readonly environment: (base: EffectiveEnvironment) => EffectiveEnvironment
      /** Present for a sea input: the sea it brings, built from the scenario's one seed and depth. */
      readonly sea?: SeaDescription | null
    }
  /** A control's new target: the state word it is written to and the value. */
  | { readonly input: AppliedInput; readonly kind: 'control'; readonly word: number; readonly target: number }

/**
 * The layout of the ships' regions, each as long as her models say (ADR 0016): per ship in the state the controls'
 * targets and currents, the hull law's state and the rig's, and in the derived buffer the hull's readout, the rig's
 * loads, the line tensions, the rig's nodes, its strips' corners, its spars' lines and its strips' sections.
 */
const layoutOf = (
  setups: readonly ShipSetup[],
): { readonly layout: StateLayout; readonly placed: readonly { setup: ShipSetup; regions: ShipRegions }[] } => {
  let stateEnd = STATE_HEADER_LENGTH
  let derivedEnd = 0
  const inState = (length: number): Region => {
    const place = { offset: stateEnd, length }
    stateEnd += length
    return place
  }
  const inDerived = (length: number): Region => {
    const place = { offset: derivedEnd, length }
    derivedEnd += length
    return place
  }
  const placed = setups.map((setup) => {
    const lengths = lengthsOf(setup)
    const regions: ShipRegions = {
      instance: setup.instance,
      controlIds: setup.controls.map((control) => control.id),
      controlTarget: inState(lengths.controls),
      controlCurrent: inState(lengths.controls),
      hull: inState(lengths.hull),
      rig: inState(lengths.rig),
      derived: {
        hull: inDerived(lengths.hullReadout),
        rigLoads: inDerived(lengths.rigLoads),
        lineTensions: inDerived(lengths.lineTensions),
        rigNodes: inDerived(lengths.rigNodes),
        strips: inDerived(lengths.strips),
        spars: inDerived(lengths.spars),
        sections: inDerived(lengths.sections),
      },
    }
    return { setup, regions }
  })
  const layout: StateLayout = {
    state: { length: stateEnd, header: STATE_HEADER },
    derived: { length: derivedEnd },
    slot: { length: stateEnd + derivedEnd, derivedOffset: stateEnd },
    ships: placed.map(({ regions }) => regions),
  }
  return { layout, placed }
}

/** Where a world starts: tick 0 at the scenario's start, or a snapshot's tick and state. */
interface Start {
  readonly tick: number
  readonly state: Float64Array | null
}

const createWorld = (document: unknown, from: Start): World => {
  const scenario = parseScenario(document)
  const gravity = standardGravity.value
  let effective = withDefaults(scenario)
  let sea = buildOrRefuse(effective.environment, gravity, scenario.seed, SCENARIO_SEA)
  let environment = createEnvironmentQuery(effective.environment, sea, gravity)
  let phases = new Float64Array(sea?.components.count ?? 0)

  const setups = effective.ships.map((_, i) => setUpShip(effective, i, environment.constants))
  setups.forEach((setup, i) => {
    if (setups.findIndex((other) => other.instance === setup.instance) < i) {
      throw new ContractError(
        'scenario',
        `ships.${String(i)}.instance`,
        `Expected a unique instance, got ${setup.instance}`,
      )
    }
  })
  const { layout, placed } = layoutOf(setups)
  const state = new Float64Array(layout.state.length)
  const derived = new Float64Array(layout.derived.length)
  const runners = placed.map(({ setup, regions }) => runShip(setup, regions, state, derived))
  const ships = placed.map(({ setup, regions }): WorldShip => ({
    instance: setup.instance,
    definitionId: setup.definition.id,
    definition: setup.definition,
    controls: setup.controls,
    regions,
    report: setup.report,
  }))

  if (from.state === null) {
    state[STATE_HEADER.version] = STATE_VERSION
    state[STATE_HEADER.shipCount] = setups.length
    for (const runner of runners) runner.start(environment)
  } else {
    const resumed = from.state
    if (resumed.length !== state.length) {
      throw new RangeError(`Expected a state buffer of ${String(state.length)} words, got ${String(resumed.length)}`)
    }
    if (resumed[STATE_HEADER.version] !== STATE_VERSION || resumed[STATE_HEADER.tick] !== from.tick) {
      throw new RangeError(
        `Expected a version ${String(STATE_VERSION)} state at tick ${String(from.tick)}, got version ${String(resumed[STATE_HEADER.version])} at tick ${String(resumed[STATE_HEADER.tick])}`,
      )
    }
    state.set(resumed)
    for (const runner of runners) runner.shape()
  }

  const applied: AppliedInput[] = []
  // In arrival order, which is the order inputs due at the same tick apply in, so the last to arrive wins on the same
  // control; stamps need not rise along it, since a future-tick input can arrive before an untimed one. The applied log
  // is in applied order, so a replay reproduces it.
  let scheduled: Scheduled[] = []

  let tick = from.tick

  // A sea input is a hard replace (ADR 0003 amendment): the band is rebuilt and its phases redrawn from the seed, so the
  // surface jumps at the applied tick rather than blending, which keeps the state a function of scenario and inputs.
  const apply = (due: readonly Scheduled[]): void => {
    let edited = false
    for (const entry of due) {
      if (entry.kind === 'control') state[entry.word] = entry.target
      else {
        effective = { ...effective, environment: entry.environment(effective.environment) }
        if (entry.sea !== undefined) {
          sea = entry.sea
          phases = new Float64Array(sea?.components.count ?? 0)
        }
        edited = true
      }
      applied.push(entry.input)
    }
    if (edited) environment = createEnvironmentQuery(effective.environment, sea, gravity)
  }

  const enter = (next: number): readonly AppliedInput[] => {
    tick = next
    const due = scheduled.filter((entry) => entry.input.tick <= tick)
    scheduled = scheduled.filter((entry) => entry.input.tick > tick)
    apply(due)
    state[STATE_HEADER.tick] = tick
    if (sea !== null) bandPhases(sea, tick, phases)
    return due.map((entry) => entry.input)
  }
  enter(tick)

  /** The word a control input's target goes to; throws ContractError for a ship or control the world lacks or a target out of range. */
  const controlWord = (input: Extract<Input, { kind: 'control' }>): number => {
    const ship = ships.find((candidate) => candidate.instance === input.ship)
    if (ship === undefined)
      throw new ContractError('input', 'ship', `Expected a ship instance of this world, got ${input.ship}`)
    const index = ship.regions.controlIds.indexOf(input.control)
    const control = ship.controls[index]
    if (control === undefined) {
      throw new ContractError('input', 'control', `Expected a control of ${input.ship}, got ${input.control}`)
    }
    if (!(control.min <= input.target && input.target <= control.max)) {
      throw new ContractError(
        'input',
        'target',
        `Expected ${input.control} within ${String(control.min)} to ${String(control.max)}, got ${String(input.target)}`,
      )
    }
    return ship.regions.controlTarget.offset + index
  }

  const schedule = (document: Input): AppliedInput => {
    const input = parseInput(document)
    const at = input.tick === undefined || input.tick <= tick ? tick + 1 : input.tick
    if (input.kind === 'control') {
      const stamped = { ...input, tick: at }
      scheduled.push({ input: stamped, kind: 'control', word: controlWord(input), target: input.target })
      return stamped
    }
    const stamped = { ...input, tick: at }
    const replace = (base: EffectiveEnvironment): EffectiveEnvironment => replaceBlock(base, input)
    // Built now against the current environment so a refused sea is refused on arrival, not at its tick; the sea reads
    // only its own block, the scenario's depth and the seed, none of which another input can change.
    scheduled.push(
      input.block === 'sea'
        ? {
            input: stamped,
            kind: 'environment',
            environment: replace,
            sea: buildOrRefuse(replace(effective.environment), gravity, effective.seed, INPUT_VALUE),
          }
        : { input: stamped, kind: 'environment', environment: replace },
    )
    return stamped
  }

  // The rig reads the wind where its strips are, at the tick the step starts in, in the environment as it stands.
  const wind: WindSampler = (points, out) => {
    environment.wind(tick, points, out)
  }

  const step = (): readonly AppliedInput[] => {
    for (const runner of runners) runner.step(environment, tick, wind)
    return enter(tick + 1)
  }

  return {
    get tick() {
      return tick
    },
    layout,
    state,
    derived,
    ships,
    get environment() {
      return environment
    },
    get sea() {
      return sea
    },
    get phases() {
      return phases
    },
    get effectiveScenario() {
      return effective
    },
    inputs: applied,
    applyInput: schedule,
    step,
    snapshot: () => ({ scenario: effective, tick, state: Float64Array.from(state) }),
  }
}

/**
 * Validates a scenario document, applies the data defaults, builds its sea, loads its ships from data at rest and starts
 * it at tick 0 with the phases formed. Throws ContractError, whose message starts with the dotted path of the field at
 * fault.
 */
export const loadWorld = (document: unknown): World => createWorld(document, { tick: 0, state: null })

/**
 * A world that continues a snapshot bit for bit (ADR 0003): its effective scenario loaded as a scenario, its state
 * buffer copied in at its tick. Inputs applied before the tick are in the scenario and the state, so the new world's
 * applied stream starts empty. Throws ContractError for a scenario the contract refuses and RangeError for a buffer that
 * is not this scenario's at that tick.
 */
export const resumeWorld = (snapshot: Snapshot): World =>
  createWorld(snapshot.scenario, { tick: snapshot.tick, state: snapshot.state })
