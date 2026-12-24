import { flexTipMass, type RigDefinition, type Sail, type SailEdge, type Vec3 } from '@luovi/core'
import { PI, sqrt } from '@luovi/core/math'

// The rig as the solver sees it (ADR 0015): points, nodes that are weighted sums of points, and flat lists of the
// constraints and strips between nodes. A point is either fixed to the hull or a particle that moves under load. Every
// attach point of the definition, every point along a spar and every point of a sail's edge is a node, so a force on a
// boom's middle, a sheet through a car and a luff in a bent mast are all the same arithmetic.
//
// A node that stands off its spar (a crane, a tang) adds a third kind of point, a standoff: no place but the node's arm
// square to the spar's axis, which the spar's tangent carries round. Weighted into a node like any point, it makes the
// node the spar's point plus the arm, and a force on it is handed to the points that set the tangent, which is the
// moment of the lever.

export interface RigOptions {
  /** Strips of cloth per sail from foot to head (the scenario's settings.sailStrips). */
  readonly rows: number
  /** kg/m^3. */
  readonly airDensity: number
  /** m/s^2. */
  readonly gravity: number
  /**
   * Height above the body origin, along the hull's own up, of the plane the air is taken not to cross under the sails,
   * m: the deck, where a hull closes the gap between the sails' feet and the water. Belongs to the hull's side of the ship definition.
   */
  readonly mirrorHeight: number
}

export interface RigSailInfo {
  readonly id: string
  /** Index of the sail's lowest strip; its strips follow from foot to head. */
  readonly firstStrip: number
  readonly strips: number
  readonly firstRung: number
}

export interface Rig {
  /** Points fixed to the hull come first, then the particles, then the standoffs. */
  readonly hullCount: number
  readonly particleCount: number
  readonly standoffCount: number
  /** Body frame, m, xyz per hull point. */
  readonly hullBody: Float64Array
  /** Body frame, m, xyz per particle: where it starts. */
  readonly particleBody: Float64Array
  /** kg per particle, the air that moves with the cloth included; what resists acceleration. */
  readonly particleMass: Float64Array
  /** Body frame, m, xyz per standoff: the arm as the definition draws it, the spar straight. */
  readonly standoffBody: Float64Array
  /**
   * What carries each standoff's arm, as nodes whose weights sum to nothing, so that each reads as a direction: the
   * spar's tangent where the arm is fixed to it, of length one on a straight spar; and the tangent and the arm as the
   * hull alone would carry them, from points fixed to it. The arm is the hull's, turned by the least rotation that
   * lays the hull's tangent on the spar's, so it follows a swing and a bend and does not roll about the spar.
   */
  readonly standoffTangent: Int32Array
  readonly standoffHullTangent: Int32Array
  readonly standoffHullArm: Int32Array

  readonly nodeCount: number
  /** Node n's terms are termOffset[n] to termOffset[n + 1]: a point and a weight each. */
  readonly termOffset: Int32Array
  readonly termPoint: Int32Array
  /** The weights with every control at rest. */
  readonly termWeightAtRest: Float64Array
  /** How a node's weights follow from its parents': weight = sum over mixes of (constant + slope * control) * parent */
  readonly mixOffset: Int32Array
  readonly mixParent: Int32Array
  readonly mixConstant: Float64Array
  readonly mixSlope: Float64Array
  /** Control index, or -1. */
  readonly mixControl: Int32Array
  /** For each term of the mix's parent, the term of this node it adds to. */
  readonly mixMapOffset: Int32Array
  readonly mixMap: Int32Array

  readonly controlIds: readonly string[]
  readonly controlRest: Float64Array
  readonly controlMin: Float64Array
  readonly controlMax: Float64Array

  /** Rigid lengths between two nodes. */
  readonly rodA: Int32Array
  readonly rodB: Int32Array
  readonly rodLength: Float64Array
  /** Two nodes held together, rigidly or by a spring of the given compliance, m/N. */
  readonly pinA: Int32Array
  readonly pinB: Int32Array
  readonly pinCompliance: Float64Array

  readonly lineIds: readonly string[]
  /** Line l runs through the nodes linePath[lineOffset[l]] to linePath[lineOffset[l + 1] - 1]. */
  readonly lineOffset: Int32Array
  readonly linePath: Int32Array
  /** m, or NaN where a control sets it. */
  readonly lineLength: Float64Array
  readonly lineControl: Int32Array
  /** N, axial stiffness E A. */
  readonly lineStiffness: Float64Array

  /** Segments of a sail's free edge: they pull and never push. */
  readonly railA: Int32Array
  readonly railB: Int32Array
  readonly railLength: Float64Array
  /** m/N. */
  readonly railCompliance: Float64Array

  /** Cloth from edge A to edge B at one height. */
  readonly rungA: Int32Array
  readonly rungB: Int32Array
  /** m of cloth between the two edges. */
  readonly rungGirth: Float64Array
  /** m of flat cloth held out past edge B. */
  readonly rungRoach: Float64Array
  /** N/m, the cloth's tensile stiffness. */
  readonly rungStiffness: Float64Array
  /** The rungs at the foot and at the head of the rung's sail, and the rung's own fraction of the height between. */
  readonly rungFoot: Int32Array
  readonly rungHead: Int32Array
  readonly rungAt: Float64Array
  /** The strips below and above the rung, or -1. */
  readonly rungLower: Int32Array
  readonly rungUpper: Int32Array

  readonly stripCount: number
  /** The strip's lower and upper rungs. */
  readonly stripLower: Int32Array
  readonly stripUpper: Int32Array

  readonly sails: readonly RigSailInfo[]

  /** Weight carried at a node, kg. */
  readonly weightNode: Int32Array
  readonly weightMass: Float64Array

  /** What the wind sees of each spar: its heel and its tip as the rig moves it, the bending tip on a spar that bends. */
  readonly sparHeel: Int32Array
  readonly sparTip: Int32Array
  readonly sparDiameter: Float64Array
  /**
   * The definition's tip node of each spar. On a spar that bends it stays where the definition puts it, as the place the
   * bending tip is sprung to, and is not where the spar ends.
   */
  readonly sparEnd: Int32Array
  /** The fraction of its length a bending spar is held at, NaN on a spar that does not bend. */
  readonly sparSupport: Float64Array

  readonly airDensity: number
  readonly gravity: number
  readonly mirrorHeight: number
  /** Positions and velocities of the particles, then each strip's attachment number and camber fraction. */
  readonly stateLength: number
  /** The definition's node ids, for reading a node's place or loading it in a benchmark. */
  readonly nodeIndex: ReadonlyMap<string, number>
  /** The definition's node ids in its own order: the order the derived buffer's rig nodes are in. */
  readonly nodeIds: readonly string[]
}

/**
 * Deflection along a beam held at its heel and at `support`, per unit of deflection at its tip, for a load at the tip:
 * Euler-Bernoulli with both lengths as fractions of the whole. Below the support the beam bows the other way.
 */
export const beamShape = (at: number, support: number): number => {
  const a = support
  const b = 1 - support
  if (at <= a) return (-at * (a * a - at * at)) / (2 * a * b)
  const x = at - a
  return (x * (2 * a * b + 3 * b * x - x * x)) / (2 * b * b)
}

interface Mix {
  readonly parent: number
  readonly constant: number
  readonly slope: number
  readonly control: number
}

/** The slope of beamShape along the beam, per unit of deflection at its tip and of the beam's length. */
const beamSlope = (at: number, support: number): number => {
  const a = support
  const b = 1 - support
  if (at <= a) return -(a * a - 3 * at * at) / (2 * a * b)
  const x = at - a
  return (2 * a * b + 6 * b * x - 3 * x * x) / (2 * b * b)
}

/** Standoff k is the point STANDOFF + k until the build ends: above any count of hull points. */
const STANDOFF = 0x40000000

interface BuildNode {
  /** Points, hull points as k, particles as -1 - k and standoffs as STANDOFF + k until the build ends. */
  readonly points: number[]
  readonly rest: number[]
  readonly mixes: Mix[]
  readonly maps: number[][]
}

/** The cut of a sail at a fraction of its height, by straight lines between the stations the definition gives. */
const cutAt = (sail: Sail, at: number, read: (station: Sail['girths'][number]) => number): number => {
  const table = [...sail.girths].sort((p, q) => p.at - q.at)
  const first = table[0]
  const last = table[table.length - 1]
  if (first === undefined || last === undefined) return 0
  if (at <= first.at) return read(first)
  for (let i = 1; i < table.length; i += 1) {
    const low = table[i - 1]
    const high = table[i]
    if (low === undefined || high === undefined) break
    if (at <= high.at) {
      const span = high.at - low.at
      return span > 0 ? read(low) + ((read(high) - read(low)) * (at - low.at)) / span : read(high)
    }
  }
  return read(last)
}

/** Builds the solver's view of a rig definition; throws RangeError on a definition that cannot be solved. */
export const buildRig = (definition: RigDefinition, options: RigOptions): Rig => {
  const { rows, airDensity, gravity, mirrorHeight } = options
  if (!(rows >= 2)) throw new RangeError(`A sail needs at least 2 strips, got ${String(rows)}`)

  const controlIds = definition.controls.map((control) => control.id)
  const controlRestValue = (index: number): number => definition.controls[index]?.rest ?? 0
  const controlOf = (id: string, user: string): number => {
    const index = controlIds.indexOf(id)
    if (index < 0) throw new RangeError(`${user} names the control ${id}, which the rig does not define`)
    return index
  }

  const hullBody: number[] = []
  const particleBody: number[] = []
  const particleMass: number[] = []
  const particleName: string[] = []
  const standoffBody: number[] = []
  const standoffTangent: number[] = []
  const standoffHullTangent: number[] = []
  const standoffHullArm: number[] = []
  const nodes: BuildNode[] = []

  const addParticle = (name: string, x: number, y: number, z: number, mass: number): number => {
    particleBody.push(x, y, z)
    particleMass.push(mass)
    particleName.push(name)
    return -particleMass.length
  }
  const baseNode = (point: number): number => {
    nodes.push({ points: [point], rest: [1], mixes: [], maps: [] })
    return nodes.length - 1
  }
  const mixNode = (mixes: Mix[]): number => {
    const points: number[] = []
    const rest: number[] = []
    const maps: number[][] = []
    for (const mix of mixes) {
      const parent = nodes[mix.parent]
      if (parent === undefined) throw new RangeError('A node was mixed from a parent that does not exist')
      const factor = mix.constant + mix.slope * (mix.control < 0 ? 0 : controlRestValue(mix.control))
      const map: number[] = []
      parent.points.forEach((point, k) => {
        let slot = points.indexOf(point)
        if (slot < 0) {
          slot = points.length
          points.push(point)
          rest.push(0)
        }
        rest[slot] = (rest[slot] ?? 0) + factor * (parent.rest[k] ?? 0)
        map.push(slot)
      })
      maps.push(map)
    }
    nodes.push({ points, rest, mixes, maps })
    return nodes.length - 1
  }
  const pointBody = (point: number): [number, number, number] => {
    const from = point < 0 ? particleBody : point < STANDOFF ? hullBody : standoffBody
    const o = 3 * (point < 0 ? -1 - point : point < STANDOFF ? point : point - STANDOFF)
    return [from[o] ?? 0, from[o + 1] ?? 0, from[o + 2] ?? 0]
  }
  /** Where a node is in the body frame with every control at rest. */
  const nodeBody = (node: number): [number, number, number] => {
    const built = nodes[node]
    let x = 0
    let y = 0
    let z = 0
    built?.points.forEach((point, k) => {
      const [px, py, pz] = pointBody(point)
      const w = built.rest[k] ?? 0
      x += w * px
      y += w * py
      z += w * pz
    })
    return [x, y, z]
  }
  const distance = (a: number, b: number): number => {
    const [ax, ay, az] = nodeBody(a)
    const [bx, by, bz] = nodeBody(b)
    return sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by) + (az - bz) * (az - bz))
  }
  /** A standoff moves against the hull when the tangent that carries it does. */
  const moves = (node: number): boolean =>
    nodes[node]?.points.some(
      (point) => point < 0 || (point >= STANDOFF && moves(standoffTangent[point - STANDOFF] ?? 0)),
    ) ?? false
  /**
   * A mass at a node resists acceleration through each particle it rides on, by the square of its weight there. What
   * it adds by turning a spar about the point its standoff is fixed at is left out.
   */
  const addInertia = (node: number, mass: number): void => {
    const built = nodes[node]
    built?.points.forEach((point, k) => {
      if (point >= 0) return
      const w = built.rest[k] ?? 0
      particleMass[-1 - point] = (particleMass[-1 - point] ?? 0) + mass * w * w
    })
  }
  const weightNode: number[] = []
  const weightMass: number[] = []
  const addMass = (node: number, mass: number): void => {
    if (!(mass > 0)) return
    addInertia(node, mass)
    weightNode.push(node)
    weightMass.push(mass)
  }

  // Nodes and spars name each other (a boom's heel is a point on the mast), so each is resolved on first use.
  const nodeDefs = new Map(definition.nodes.map((node) => [node.id, node]))
  const sparDefs = new Map(definition.spars.map((spar) => [spar.id, spar]))
  const nodeIndex = new Map<string, number>()
  const resolving = new Set<string>()
  const sparFlexNode = new Map<string, number>()

  const sparOf = (sparId: string, user: string) => {
    const spar = sparDefs.get(sparId)
    if (spar === undefined) throw new RangeError(`${user} names the spar ${sparId}, which the rig does not define`)
    return spar
  }

  const sparPoint = (sparId: string, at: number, user: string): number => {
    const spar = sparOf(sparId, user)
    const heel = resolveNode(spar.heel, `Spar ${sparId}`)
    const tip = resolveNode(spar.tip, `Spar ${sparId}`)
    if (spar.flex === undefined) {
      return mixNode([
        { parent: heel, constant: 1 - at, slope: 0, control: -1 },
        { parent: tip, constant: at, slope: 0, control: -1 },
      ])
    }
    let flex = sparFlexNode.get(sparId)
    if (flex === undefined) {
      const [x, y, z] = nodeBody(tip)
      flex = baseNode(addParticle(`the tip of spar ${sparId}`, x, y, z, 0))
      sparFlexNode.set(sparId, flex)
    }
    const shape = beamShape(at, spar.flex.support)
    return mixNode([
      { parent: heel, constant: 1 - at, slope: 0, control: -1 },
      { parent: tip, constant: at - shape, slope: 0, control: -1 },
      { parent: flex, constant: shape, slope: 0, control: -1 },
    ])
  }

  /**
   * The node `offset` (body frame, m) from a spar's point: the offset's part along the spar's axis rides the tangent
   * there by plain weights, which carries the spar's line on past its end, and its part square to the axis is a
   * standoff.
   */
  const offsetPoint = (sparId: string, at: number, offset: Vec3, user: string): number => {
    const onAxis = sparPoint(sparId, at, user)
    const spar = sparOf(sparId, user)
    const heel = resolveNode(spar.heel, `Spar ${sparId}`)
    const tip = resolveNode(spar.tip, `Spar ${sparId}`)
    const length = distance(heel, tip)
    if (!(length > 0)) throw new RangeError(`Spar ${sparId} has no length`)
    const [hx, hy, hz] = nodeBody(heel)
    const [tx, ty, tz] = nodeBody(tip)
    const ax = (tx - hx) / length
    const ay = (ty - hy) / length
    const az = (tz - hz) / length
    const along = offset[0] * ax + offset[1] * ay + offset[2] * az
    const arm: Vec3 = [offset[0] - along * ax, offset[1] - along * ay, offset[2] - along * az]

    // The spar's line is (1 - at) heel + (at - shape) tip + shape bendingTip; its tangent is that line's slope.
    const flex = sparFlexNode.get(sparId)
    const slope = spar.flex === undefined ? 0 : beamSlope(at, spar.flex.support)
    const tangent = mixNode([
      { parent: heel, constant: -1 / length, slope: 0, control: -1 },
      { parent: tip, constant: (1 - slope) / length, slope: 0, control: -1 },
      ...(flex === undefined ? [] : [{ parent: flex, constant: slope / length, slope: 0, control: -1 }]),
    ])
    // Three points fixed to the hull where the node's point on the spar starts hold the tangent and the arm as the
    // hull alone carries them, in whatever frame the points are read in.
    const [px, py, pz] = nodeBody(onAxis)
    const hullPoint = (x: number, y: number, z: number): number => {
      hullBody.push(x, y, z)
      return baseNode(hullBody.length / 3 - 1)
    }
    const from = hullPoint(px, py, pz)
    const direction = (to: number): number =>
      mixNode([
        { parent: to, constant: 1, slope: 0, control: -1 },
        { parent: from, constant: -1, slope: 0, control: -1 },
      ])
    const hullTangent = direction(hullPoint(px + ax, py + ay, pz + az))
    const hullArm = direction(hullPoint(px + arm[0], py + arm[1], pz + arm[2]))

    standoffBody.push(...arm)
    standoffTangent.push(tangent)
    standoffHullTangent.push(hullTangent)
    standoffHullArm.push(hullArm)
    const standoff = baseNode(STANDOFF + standoffTangent.length - 1)
    return mixNode([
      { parent: onAxis, constant: 1, slope: 0, control: -1 },
      { parent: tangent, constant: along, slope: 0, control: -1 },
      { parent: standoff, constant: 1, slope: 0, control: -1 },
    ])
  }

  function resolveNode(id: string, user: string): number {
    const known = nodeIndex.get(id)
    if (known !== undefined) return known
    const node = nodeDefs.get(id)
    if (node === undefined) throw new RangeError(`${user} names the node ${id}, which the rig does not define`)
    if (resolving.has(id)) throw new RangeError(`The node ${id} is defined in terms of itself`)
    resolving.add(id)
    let index: number
    if (node.kind === 'hull') {
      hullBody.push(...node.position)
      index = baseNode(hullBody.length / 3 - 1)
    } else if (node.kind === 'free') {
      const [x, y, z] = node.position
      index = baseNode(addParticle(`the free node ${id}`, x, y, z, 0))
      addMass(index, node.mass.value)
    } else if (node.kind === 'spar') {
      index =
        node.offset === undefined
          ? sparPoint(node.spar, node.at, `Node ${id}`)
          : offsetPoint(node.spar, node.at, node.offset, `Node ${id}`)
    } else {
      const control = controlOf(node.control, `Node ${id}`)
      index = mixNode([
        { parent: resolveNode(node.from, `Node ${id}`), constant: 1, slope: -1, control },
        { parent: resolveNode(node.to, `Node ${id}`), constant: 0, slope: 1, control },
      ])
    }
    resolving.delete(id)
    nodeIndex.set(id, index)
    return index
  }
  for (const node of definition.nodes) resolveNode(node.id, 'The rig')

  const rodA: number[] = []
  const rodB: number[] = []
  const rodLength: number[] = []
  const pinA: number[] = []
  const pinB: number[] = []
  const pinCompliance: number[] = []
  const sparHeel: number[] = []
  const sparTip: number[] = []
  const sparDiameter: number[] = []
  const sparEnd: number[] = []
  const sparSupport: number[] = []

  for (const spar of definition.spars) {
    const user = `Spar ${spar.id}`
    const heel = resolveNode(spar.heel, user)
    const tip = resolveNode(spar.tip, user)
    const length = distance(heel, tip)
    if (!(length > 0)) throw new RangeError(`${user} has no length`)
    const movable = moves(heel) || moves(tip)
    if (movable) {
      rodA.push(heel)
      rodB.push(tip)
      rodLength.push(length)
      // A third of a uniform rod at each end gives its inertia about either end; its weight sits at its middle. A spar
      // fixed to the hull at both ends is part of the hull's own mass and carries none here but its bending tip's.
      addInertia(heel, spar.mass.value / 3)
      addInertia(tip, spar.mass.value / 3)
      if (spar.mass.value > 0) {
        weightNode.push(sparPoint(spar.id, 0.5, user))
        weightMass.push(spar.mass.value)
      }
    }
    if (spar.flex !== undefined) {
      const top = sparPoint(spar.id, 1, user)
      const overhang = (1 - spar.flex.support) * length
      rodA.push(heel)
      rodB.push(top)
      rodLength.push(length)
      pinA.push(top)
      pinB.push(tip)
      // The tip of a beam held at heel and support gives b^2 (a + b) / (3 E I) per unit of load.
      pinCompliance.push((overhang * overhang * length) / (3 * spar.flex.stiffness.value))
      // The share of the spar that swings with the tip. A spar that moves is weighed at its middle above, so its tip
      // adds inertia only; on a spar fixed to the hull the rig carries this share, weight and momentum, and the hull's
      // rigid body leaves it out (core's rodMass), so no kilogram is in both.
      if (movable) addInertia(top, flexTipMass(spar))
      else addMass(top, flexTipMass(spar))
    }
    if (spar.pivot !== undefined) {
      pinA.push(sparPoint(spar.id, spar.pivot.at, user))
      pinB.push(resolveNode(spar.pivot.node, user))
      pinCompliance.push(0)
    }
    sparHeel.push(heel)
    sparTip.push(spar.flex === undefined ? tip : sparPoint(spar.id, 1, user))
    sparDiameter.push(spar.diameter.value)
    sparEnd.push(tip)
    sparSupport.push(spar.flex === undefined ? Number.NaN : spar.flex.support)
  }

  const lineOffset: number[] = [0]
  const linePath: number[] = []
  const lineLength: number[] = []
  const lineControl: number[] = []
  const lineStiffness: number[] = []
  for (const line of definition.lines) {
    const user = `Line ${line.id}`
    for (const id of line.path) linePath.push(resolveNode(id, user))
    lineOffset.push(linePath.length)
    if ('fixed' in line.length) {
      lineLength.push(line.length.fixed)
      lineControl.push(-1)
    } else {
      lineLength.push(Number.NaN)
      lineControl.push(controlOf(line.length.control, user))
    }
    lineStiffness.push(line.stiffness.value)
  }

  const railA: number[] = []
  const railB: number[] = []
  const railLength: number[] = []
  const railCompliance: number[] = []
  const rungA: number[] = []
  const rungB: number[] = []
  const rungGirth: number[] = []
  const rungRoach: number[] = []
  const rungStiffness: number[] = []
  const rungFoot: number[] = []
  const rungHead: number[] = []
  const rungAt: number[] = []
  const rungLower: number[] = []
  const rungUpper: number[] = []
  const stripLower: number[] = []
  const stripUpper: number[] = []
  const sails: RigSailInfo[] = []

  /** The nodes of one edge from its foot corner to its head corner, rows + 1 of them. */
  const buildRail = (sail: Sail, edge: SailEdge, foot: number, head: number, name: string): number[] => {
    const rail = [foot]
    if (edge.attach === 'spar') {
      for (let i = 1; i < rows; i += 1) {
        rail.push(sparPoint(edge.spar, edge.from + ((edge.to - edge.from) * i) / rows, `Sail ${sail.id}`))
      }
      rail.push(head)
      return rail
    }
    const [fx, fy, fz] = nodeBody(foot)
    const [hx, hy, hz] = nodeBody(head)
    for (let i = 1; i < rows; i += 1) {
      const t = i / rows
      const particle = addParticle(
        `edge ${name} of sail ${sail.id}`,
        fx + (hx - fx) * t,
        fy + (hy - fy) * t,
        fz + (hz - fz) * t,
        0,
      )
      rail.push(baseNode(particle))
    }
    rail.push(head)
    const piece = edge.length / rows
    for (let i = 0; i < rows; i += 1) {
      const low = rail[i] ?? 0
      const high = rail[i + 1] ?? 0
      railA.push(low)
      railB.push(high)
      railLength.push(piece)
      railCompliance.push(piece / edge.stiffness.value)
      addMass(low, 0.5 * edge.linearMass.value * piece)
      addMass(high, 0.5 * edge.linearMass.value * piece)
    }
    return rail
  }

  for (const sail of definition.sails) {
    const user = `Sail ${sail.id}`
    const a0 = resolveNode(sail.corners.a0, user)
    const b0 = resolveNode(sail.corners.b0, user)
    const a1 = resolveNode(sail.corners.a1, user)
    const b1 = resolveNode(sail.corners.b1, user)
    const railOfA = buildRail(sail, sail.edgeA, a0, a1, 'A')
    const railOfB = buildRail(sail, sail.edgeB, b0, b1, 'B')
    const firstRung = rungA.length
    const firstStrip = stripLower.length
    for (let i = 0; i <= rows; i += 1) {
      rungA.push(railOfA[i] ?? 0)
      rungB.push(railOfB[i] ?? 0)
      rungGirth.push(cutAt(sail, i / rows, (station) => station.length))
      rungRoach.push(cutAt(sail, i / rows, (station) => station.roach))
      rungStiffness.push(sail.cloth.stiffness.value)
      rungFoot.push(firstRung)
      rungHead.push(firstRung + rows)
      rungAt.push(i / rows)
      rungLower.push(i > 0 ? firstStrip + i - 1 : -1)
      rungUpper.push(i < rows ? firstStrip + i : -1)
    }
    for (let i = 0; i < rows; i += 1) {
      stripLower.push(firstRung + i)
      stripUpper.push(firstRung + i + 1)
      const corners = [railOfA[i] ?? 0, railOfB[i] ?? 0, railOfA[i + 1] ?? 0, railOfB[i + 1] ?? 0]
      const girth =
        0.5 *
        ((rungGirth[firstRung + i] ?? 0) +
          (rungGirth[firstRung + i + 1] ?? 0) +
          (rungRoach[firstRung + i] ?? 0) +
          (rungRoach[firstRung + i + 1] ?? 0))
      const height = 0.5 * (distance(corners[0] ?? 0, corners[2] ?? 0) + distance(corners[1] ?? 0, corners[3] ?? 0))
      const cloth = sail.cloth.arealMass.value * girth * height
      // The air a plate of this chord carries with it when it moves square to itself, rho pi c^2 / 4 per unit of span
      // (Lamb, Hydrodynamics, art. 71). It is lumped on the edges as if it resisted motion in every direction.
      const air = 0.25 * airDensity * PI * girth * girth * height
      for (const corner of corners) {
        addMass(corner, 0.25 * cloth)
        addInertia(corner, 0.25 * air)
      }
    }
    sails.push({ id: sail.id, firstStrip, strips: rows, firstRung })
  }

  particleMass.forEach((mass, k) => {
    if (!(mass > 0)) throw new RangeError(`${particleName[k] ?? 'A particle'} carries no mass, so no force can move it`)
  })

  const hullCount = hullBody.length / 3
  const particleCount = particleMass.length
  const finalPoint = (point: number): number =>
    point < 0 ? hullCount - 1 - point : point < STANDOFF ? point : hullCount + particleCount + point - STANDOFF
  const termOffset = new Int32Array(nodes.length + 1)
  const mixOffset = new Int32Array(nodes.length + 1)
  const termPoint: number[] = []
  const termWeightAtRest: number[] = []
  const mixParent: number[] = []
  const mixConstant: number[] = []
  const mixSlope: number[] = []
  const mixControl: number[] = []
  const mixMapOffset: number[] = [0]
  const mixMap: number[] = []
  nodes.forEach((node, n) => {
    const start = termPoint.length
    node.points.forEach((point, k) => {
      termPoint.push(finalPoint(point))
      termWeightAtRest.push(node.rest[k] ?? 0)
    })
    node.mixes.forEach((mix, m) => {
      mixParent.push(mix.parent)
      mixConstant.push(mix.constant)
      mixSlope.push(mix.slope)
      mixControl.push(mix.control)
      for (const slot of node.maps[m] ?? []) mixMap.push(start + slot)
      mixMapOffset.push(mixMap.length)
    })
    termOffset[n + 1] = termPoint.length
    mixOffset[n + 1] = mixParent.length
  })

  const stripCount = stripLower.length
  return {
    hullCount,
    particleCount,
    standoffCount: standoffTangent.length,
    hullBody: Float64Array.from(hullBody),
    particleBody: Float64Array.from(particleBody),
    particleMass: Float64Array.from(particleMass),
    standoffBody: Float64Array.from(standoffBody),
    standoffTangent: Int32Array.from(standoffTangent),
    standoffHullTangent: Int32Array.from(standoffHullTangent),
    standoffHullArm: Int32Array.from(standoffHullArm),
    nodeCount: nodes.length,
    termOffset,
    termPoint: Int32Array.from(termPoint),
    termWeightAtRest: Float64Array.from(termWeightAtRest),
    mixOffset,
    mixParent: Int32Array.from(mixParent),
    mixConstant: Float64Array.from(mixConstant),
    mixSlope: Float64Array.from(mixSlope),
    mixControl: Int32Array.from(mixControl),
    mixMapOffset: Int32Array.from(mixMapOffset),
    mixMap: Int32Array.from(mixMap),
    controlIds,
    controlRest: Float64Array.from(definition.controls.map((control) => control.rest)),
    controlMin: Float64Array.from(definition.controls.map((control) => control.min)),
    controlMax: Float64Array.from(definition.controls.map((control) => control.max)),
    rodA: Int32Array.from(rodA),
    rodB: Int32Array.from(rodB),
    rodLength: Float64Array.from(rodLength),
    pinA: Int32Array.from(pinA),
    pinB: Int32Array.from(pinB),
    pinCompliance: Float64Array.from(pinCompliance),
    lineIds: definition.lines.map((line) => line.id),
    lineOffset: Int32Array.from(lineOffset),
    linePath: Int32Array.from(linePath),
    lineLength: Float64Array.from(lineLength),
    lineControl: Int32Array.from(lineControl),
    lineStiffness: Float64Array.from(lineStiffness),
    railA: Int32Array.from(railA),
    railB: Int32Array.from(railB),
    railLength: Float64Array.from(railLength),
    railCompliance: Float64Array.from(railCompliance),
    rungA: Int32Array.from(rungA),
    rungB: Int32Array.from(rungB),
    rungGirth: Float64Array.from(rungGirth),
    rungRoach: Float64Array.from(rungRoach),
    rungStiffness: Float64Array.from(rungStiffness),
    rungFoot: Int32Array.from(rungFoot),
    rungHead: Int32Array.from(rungHead),
    rungAt: Float64Array.from(rungAt),
    rungLower: Int32Array.from(rungLower),
    rungUpper: Int32Array.from(rungUpper),
    stripCount,
    stripLower: Int32Array.from(stripLower),
    stripUpper: Int32Array.from(stripUpper),
    sails,
    weightNode: Int32Array.from(weightNode),
    weightMass: Float64Array.from(weightMass),
    sparHeel: Int32Array.from(sparHeel),
    sparTip: Int32Array.from(sparTip),
    sparDiameter: Float64Array.from(sparDiameter),
    sparEnd: Int32Array.from(sparEnd),
    sparSupport: Float64Array.from(sparSupport),
    airDensity,
    gravity,
    mirrorHeight,
    stateLength: 6 * particleCount + 3 * stripCount,
    nodeIndex,
    nodeIds: definition.nodes.map((node) => node.id),
  }
}

/** A mass and its centre of gravity: kg, and m in the body frame. */
export interface RigWeight {
  readonly mass: number
  readonly centre: Vec3
}

/**
 * The weight the rig carries, with every particle where the definition puts it and every control at rest: the boom,
 * the cloth and its edges, the free corners and blocks, a pole, a bending mast's tip. This is what the rig's force
 * loads the hull with in still air, and what a load condition's rigid body leaves out (ADR 0016). The cloth's weight is
 * spread over the rig's strips, which places it to within a strip's height and does not change its total for a sail
 * cut at those strips' fractions.
 */
export const rigWeight = (rig: Rig): RigWeight => {
  const centre: [number, number, number] = [0, 0, 0]
  let mass = 0
  rig.weightNode.forEach((node, i) => {
    const kg = rig.weightMass[i] ?? 0
    mass += kg
    for (let term = rig.termOffset[node] ?? 0; term < (rig.termOffset[node + 1] ?? 0); term += 1) {
      const point = rig.termPoint[term] ?? 0
      const particle = point - rig.hullCount
      const standoff = particle - rig.particleCount
      const from = particle < 0 ? rig.hullBody : standoff < 0 ? rig.particleBody : rig.standoffBody
      const o = 3 * (particle < 0 ? point : standoff < 0 ? particle : standoff)
      const w = kg * (rig.termWeightAtRest[term] ?? 0)
      centre[0] += w * (from[o] ?? 0)
      centre[1] += w * (from[o + 1] ?? 0)
      centre[2] += w * (from[o + 2] ?? 0)
    }
  })
  return mass > 0 ? { mass, centre: [centre[0] / mass, centre[1] / mass, centre[2] / mass] } : { mass, centre }
}
