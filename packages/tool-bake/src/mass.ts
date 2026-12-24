import {
  composeRig,
  ContractError,
  type HullBlock,
  type MassItem,
  type MassProperties,
  type ParsedAuthoredShip,
  type RigDefinition,
  rodMass,
  sumMasses,
  type Vec3,
} from '@luovi/core'
import { sqrt } from '@luovi/core/math'
import { hydrostatics } from './hydrostatics.ts'

// The mass items as the contract holds them (ADR 0016), from the kinds a source gives them in: a body with radii of
// gyration or a tensor, a rod along a path that may hang on the rig, ballast whose mass a load condition's target
// sets, and a tank model's load that floats the hull on a waterline. Whatever the bake can compute from the authored
// geometry and rules it computes here, so that nothing in an authored mass table is a figure worked out elsewhere that
// goes stale when an item, the rig or the lines change.

type AuthoredItem = ParsedAuthoredShip['massItems'][number]
type Rod = Extract<AuthoredItem, { kind: 'rod' }>
type Ballast = Extract<AuthoredItem, { kind: 'ballast' }>
type Afloat = Extract<AuthoredItem, { kind: 'afloat' }>
type RodPoint = Rod['path'][number]

const add = (a: Vec3, b: Vec3 | undefined): Vec3 => (b === undefined ? a : [a[0] + b[0], a[1] + b[1], a[2] + b[2]])
const lerp = (a: Vec3, b: Vec3, at: number): Vec3 => [
  a[0] + at * (b[0] - a[0]),
  a[1] + at * (b[1] - a[1]),
  a[2] + at * (b[2] - a[2]),
]
const distance = (a: Vec3, b: Vec3): number => {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  return sqrt(dx * dx + dy * dy + dz * dz)
}

/**
 * Where the rig puts its nodes and spar points at rest: a hull or free node where it is authored, a spar's point on the
 * straight line from its heel to its tip, a node standing off its spar by its offset from there, a slide at its
 * control's rest. A bending spar's rest is straight, as the rig block draws it. `at` names the field a failure is
 * reported at.
 */
const restPlaces = (rig: RigDefinition) => {
  const nodes = new Map(rig.nodes.map((node) => [node.id, node]))
  const spars = new Map(rig.spars.map((spar) => [spar.id, spar]))
  const rests = new Map(rig.controls.map((control) => [control.id, control.rest]))
  const placing = new Set<string>()
  const refuse = (at: string, reason: string): never => {
    throw new ContractError('authored', at, reason)
  }
  const sparPoint = (name: string, along: number, at: string): Vec3 => {
    const spar = spars.get(name)
    if (spar === undefined) return refuse(at, `Expected a spar of the base rig, got ${name}`)
    return lerp(node(spar.heel, at), node(spar.tip, at), along)
  }
  function node(name: string, at: string): Vec3 {
    const found = nodes.get(name)
    if (found === undefined) return refuse(at, `Expected a node of the base rig, got ${name}`)
    if (placing.has(name)) return refuse(at, `Expected a node placed by other nodes, got ${name}, which names itself`)
    placing.add(name)
    const place =
      found.kind === 'hull' || found.kind === 'free'
        ? found.position
        : found.kind === 'spar'
          ? add(sparPoint(found.spar, found.at, at), found.offset)
          : lerp(node(found.from, at), node(found.to, at), rests.get(found.control) ?? 0)
    placing.delete(name)
    return place
  }
  return { node, sparPoint }
}

const pointOf = (point: RodPoint, rig: ReturnType<typeof restPlaces>, at: string): Vec3 => {
  if (Array.isArray(point)) return point
  if ('node' in point) return add(rig.node(point.node, at), point.offset)
  return add(rig.sparPoint(point.spar, point.at, at), point.offset)
}

/** A rod's pieces summed: each a uniform rod of its share of the mass, by its length. */
const rodItem = (rod: Rod, rig: ReturnType<typeof restPlaces>, at: string): MassItem => {
  const points = rod.path.map((point, i) => pointOf(point, rig, `${at}.path.${String(i)}`))
  const pieces = points.slice(1).map((to, i) => ({ from: points[i] ?? to, to, length: distance(points[i] ?? to, to) }))
  const length = pieces.reduce((sum, piece) => sum + piece.length, 0)
  if (!(length > 0)) throw new ContractError('authored', `${at}.path`, 'Expected a path of some length')
  const perMetre = rod.linearMass ?? (rod.mass ?? 0) / length
  const summed = sumMasses(
    pieces
      .filter((piece) => piece.length > 0)
      .map((piece) =>
        rodMass({ id: rod.id, mass: perMetre * piece.length, tipMass: 0, heel: piece.from, tip: piece.to }),
      ),
  )
  return { id: rod.id, mass: summed.mass, centre: summed.centre, inertia: summed.inertia, src: rod.src }
}

/** Radii of gyration about the body axes through the item's centre become the tensor's diagonal, m r^2. */
const radiiTensor = (mass: number, [rx, ry, rz]: Vec3): MassItem['inertia'] => ({
  xx: mass * rx * rx,
  yy: mass * ry * ry,
  zz: mass * rz * rz,
  xy: 0,
  xz: 0,
  yz: 0,
})

/**
 * A tank model's load: the mass the hull displaces floating level at the item's waterline, on the centreplane over the
 * centre of buoyancy there, by the bake's own hydrostatics of the stations as written.
 */
const afloatItem = (item: Afloat, hull: Pick<HullBlock, 'stations' | 'blades'>): MassItem => {
  const level = hydrostatics(hull, { z: item.waterline }, item.density.value)
  const mass = level.displacement
  return {
    id: item.id,
    mass,
    centre: [level.buoyancyX, 0, item.height],
    inertia: radiiTensor(mass, item.radii),
    src: item.src,
  }
}

/**
 * Each ballast item's mass: the lead its load condition needs to reach its target, the target less what is weighed
 * without it (the condition's other items and the base rig's spars), shared among the condition's ballast items.
 */
const ballastMasses = (
  authored: ParsedAuthoredShip,
  known: ReadonlyMap<string, MassProperties>,
  spars: number,
): Map<string, number> => {
  const ballast = authored.massItems.flatMap((item, i) =>
    'kind' in item && item.kind === 'ballast' ? [{ item, at: `massItems.${String(i)}` }] : [],
  )
  const masses = new Map<string, number>()
  const conditions = new Set(ballast.map(({ item }) => item.target.loadCondition))
  for (const name of conditions) {
    const group = ballast.filter(({ item }) => item.target.loadCondition === name)
    const first: Ballast | undefined = group[0]?.item
    const condition = Object.hasOwn(authored.loadConditions, name) ? authored.loadConditions[name] : undefined
    for (const { item, at } of group) {
      if (condition === undefined) {
        throw new ContractError('authored', `${at}.target.loadCondition`, `Expected a load condition, got ${name}`)
      }
      if (!condition.items.includes(item.id)) {
        throw new ContractError('authored', `${at}.target.loadCondition`, `Expected ${name} to carry ${item.id}`)
      }
      if (item.target.mass.value !== first?.target.mass.value) {
        throw new ContractError('authored', `${at}.target.mass`, `Expected the one target the ballast of ${name} has`)
      }
    }
    const lead = group.map(({ item }) => item.id)
    let weighed = spars
    for (const id of condition?.items ?? []) {
      if (lead.includes(id)) continue
      const item = known.get(id)
      if (item === undefined) {
        throw new ContractError(
          'authored',
          `loadConditions.${name}.items`,
          `Expected no ballast but its own in the load condition ballast brings to a target, got ${id}`,
        )
      }
      weighed += item.mass
    }
    const needed = (first?.target.mass.value ?? 0) - weighed
    if (!(needed > 0)) {
      throw new ContractError(
        'authored',
        `${group[0]?.at ?? 'massItems'}.target.mass`,
        `Expected a target above the ${String(weighed)} kg ${name} weighs without its ballast`,
      )
    }
    const shares = group.reduce((sum, { item }) => sum + item.share, 0)
    for (const { item } of group) masses.set(item.id, (needed * item.share) / shares)
  }
  return masses
}

/** The contract's mass items, in the authored order, of the hull's stations and blades as the definition holds them. */
export const bakeMassItems = (
  authored: ParsedAuthoredShip,
  hull: Pick<HullBlock, 'stations' | 'blades'>,
): MassItem[] => {
  const rig = composeRig(authored.rig, [])
  const places = restPlaces(rig)
  const known = new Map<string, MassItem>()
  authored.massItems.forEach((item, i) => {
    if (!('kind' in item)) {
      const { inertia, ...rest } = item
      const tensor = inertia.kind === 'tensor' ? inertia.tensor : radiiTensor(item.mass, inertia.radii)
      known.set(item.id, { ...rest, inertia: tensor })
    } else if (item.kind === 'rod') known.set(item.id, rodItem(item, places, `massItems.${String(i)}`))
    else if (item.kind === 'afloat') known.set(item.id, afloatItem(item, hull))
  })
  const spars = rig.spars.reduce((sum, spar) => sum + spar.mass.value, 0)
  const lead = ballastMasses(authored, known, spars)
  return authored.massItems.map((item): MassItem => {
    if ('kind' in item && item.kind === 'ballast') {
      const mass = lead.get(item.id) ?? 0
      return { id: item.id, mass, centre: item.centre, inertia: radiiTensor(mass, item.radii), src: item.src }
    }
    const baked = known.get(item.id)
    if (baked === undefined) throw new ContractError('authored', 'massItems', `Expected ${item.id} converted`)
    return baked
  })
}
