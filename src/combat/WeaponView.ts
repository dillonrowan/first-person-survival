import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { blockPose, BodyPose, chargePose, guardPose, heldToolPose, lerpBodyPose, shieldBlockPose, swingPose } from "./BodySwings";
import { BowString } from "./BowString";
import { CrossbowRig } from "./CrossbowRig";
import { DM_CLIPS, DmClip } from "./DmKeyframes";
import { DOUBLE_SLASH_CLIP } from "./DoubleSlash";
import type { KickController } from "./Kick";
import { BLOCKED_CLIP, LODGE_CLIP, LODGE_FPS } from "./LodgeClip";
import type { MeleeController } from "./MeleeController";
import type { MoveDef, PowerDirection } from "./moves";
import { clearWeapon, eyeClearance, heldPitch, heldPoints } from "./TorsoClearance";
import { castFrame, castStyle, OFF_HAND_REST } from "./CastGesture";
import { createPlaceholderWeapon } from "./PlaceholderWeapons";
import { tuning } from "./tuning";
import { UNARMED, type WeaponDef } from "./weapons";
import type { ToolMotion } from "../skills/SkillContext";

/** Position (camera space, tiles) and orientation of the held weapon. */
type Pose = { pos: THREE.Vector3; quat: THREE.Quaternion };

/** A pose from a position and YXZ Euler angles (radians). */
/**
 * A pose from a position and where the weapon's +Y (blade, muzzle) and +Z (edge, rail) point;
 * `up` is made square to `forward`.
 */
function axes(px: number, py: number, pz: number, forward: THREE.Vector3, up: THREE.Vector3): Pose {
    const y = forward.clone().normalize();
    const z = up.clone().addScaledVector(y, -up.dot(y)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    return {
        pos: new THREE.Vector3(px, py, pz),
        quat: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)),
    };
}

function euler(px: number, py: number, pz: number, rx: number, ry: number, rz: number): Pose {
    return {
        pos: new THREE.Vector3(px, py, pz),
        quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
    };
}

const KICK_ASIDE = euler(0.42, -0.45, -0.35, -0.6, -0.3, -0.6);
const BOW_REST = euler(0.2, -0.35, -0.5, -0.3, 0.3, 0.4);
/** Canted clockwise about the grip, below the reticule, so the upper limb clears the aim point. */
const BOW_DRAWN = euler(0.05, -0.08, -0.55, 0, 0, -0.4);

/**
 * Crossbow (contract: muzzle +Y, rail +Z) at the aim: shouldered low on the right, the rail angled
 * in so the bolt runs toward the reticule (aimAlong does the rest), muzzle forward.
 */
const CROSSBOW_AIM = euler(0.13, -0.2, -0.44, -Math.PI / 2, 0, 0);
/**
 * Spanning: lowered in front, muzzle tipped down and away, turned over so the rail faces the eye and
 * the string is seen pulled back toward the butt, and the bolt laid in its groove.
 */
const CROSSBOW_RELOAD = axes(0.06, -0.18, -0.5, new THREE.Vector3(-0.15, -0.6, -0.78), new THREE.Vector3(0, -0.78, 0.6));
/**
 * Fishing tools (models with `userData.hold`). A rod is held low on the right, angled up and out
 * with its reel and guides underneath; a net, pot or harpoon is held out in front, head forward.
 */
const ROD_REST = axes(0.2, -0.32, -0.32, new THREE.Vector3(-0.1, 0.5, -1), new THREE.Vector3(0, -1, 0.3));
const TOOL_REST = axes(0.2, -0.26, -0.36, new THREE.Vector3(-0.25, 0.32, -1), new THREE.Vector3(0, -1, 0));
/**
 * Keyed tool strokes over t 0..1: [t, pitch about the grip (radians, + lifts the far end), rise,
 * forward reach (tiles)]. The cast swings the rod back over the shoulder and whips it out; a scoop
 * lifts the net, plunges it into the water, drags it back through and lifts it out; a stab draws the
 * harpoon back and drives it down and forward. [design]
 */
type StrokeKey = readonly [t: number, pitch: number, rise: number, reach: number];
const STROKES: Record<"cast" | "scoop" | "stab", readonly StrokeKey[]> = {
    cast: [[0, 0, 0, 0], [0.35, 1.15, 0.08, -0.05], [0.52, -0.4, -0.02, 0.1], [0.7, -0.25, 0, 0.05], [1, 0, 0, 0]],
    scoop: [[0, 0, 0, 0], [0.25, 0.35, 0.05, 0], [0.42, -0.6, -0.04, 0.3], [0.7, -0.45, -0.03, -0.02], [0.85, 0.3, 0.04, -0.02], [1, 0, 0, 0]],
    stab: [[0, 0, 0, 0], [0.3, 0.25, 0.06, -0.12], [0.42, -0.45, -0.04, 0.55], [0.6, -0.4, -0.03, 0.45], [1, 0, 0, 0]],
};

function stroke(keys: readonly StrokeKey[], t: number): { pitch: number; rise: number; reach: number } {
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
    const [t0, p0, r0, f0] = keys[i];
    const [t1, p1, r1, f1] = keys[i + 1];
    const k = smooth(Math.min(1, Math.max(0, (t - t0) / Math.max(1e-6, t1 - t0))));
    return { pitch: lerp(p0, p1, k), rise: lerp(r0, r1, k), reach: lerp(f0, f1, k) };
}

/**
 * The mining stroke, keyed as whole poses over t 0..1 (each key: t, the pose, and whether the move
 * into it eases in and out or snaps through as a blow): a pickaxe is lifted overhead and driven
 * straight down onto the rock in front. The impact key matches MINE_STROKE (src/skills/gathering.ts).
 * Woodcutting has no stroke of its own: an axe's attack swing that lodges in a tree chops it. [design]
 */
type GatherKey = { t: number; pose: Pose; blow?: boolean };
const GATHER_REST = axes(0.22, -0.3, -0.42, new THREE.Vector3(-0.2, 0.75, -0.65), new THREE.Vector3(-0.6, 0.2, -0.8));
const GATHER_STROKES: Record<"mine", GatherKey[]> = {
    mine: [
        { t: 0, pose: GATHER_REST },
        { t: 0.42, pose: axes(0.16, 0.08, -0.22, new THREE.Vector3(0.05, 0.8, 0.6), new THREE.Vector3(0, 0.55, -0.85)) },
        { t: 0.55, pose: axes(0.1, -0.2, -0.4, new THREE.Vector3(-0.2, 0.05, -1), new THREE.Vector3(0, -1, -0.1)), blow: true },
        { t: 0.7, pose: axes(0.1, -0.2, -0.39, new THREE.Vector3(-0.2, 0.08, -1), new THREE.Vector3(0, -1, -0.1)) },
        { t: 1, pose: GATHER_REST },
    ],
};

/** Seconds to blend into or out of a gathering stroke. [design] */
const GATHER_BLEND = 0.15;
/**
 * While a power attack is wound up, the grip (and the hand on it) is held at least this far from
 * the eyes (tiles) and this far off the line of sight (radians): the wind-up poses bring the grip
 * in front of the face, where the hand would block the view. Eased in and out over CLEAR_BLEND
 * seconds. [design]
 */
const GRIP_CLEAR_DISTANCE = 0.3;
const GRIP_CLEAR_ANGLE = 0.55;
const CLEAR_BLEND = 0.15;

/** `pos` (camera space, -Z ahead) moved out to GRIP_CLEAR_DISTANCE and off the line of sight. */
export function clearOfView(pos: THREE.Vector3): THREE.Vector3 {
    const lateral = Math.hypot(pos.x, pos.y);
    // Straight ahead: aside towards the lower right, where the right hand comes from.
    const [dx, dy] = lateral < 1e-4 ? [Math.SQRT1_2, -Math.SQRT1_2] : [pos.x / lateral, pos.y / lateral];
    const angle = Math.max(Math.atan2(lateral, -pos.z), GRIP_CLEAR_ANGLE);
    const distance = Math.max(pos.length(), GRIP_CLEAR_DISTANCE);
    const side = Math.sin(angle) * distance;
    return new THREE.Vector3(dx * side, dy * side, -Math.cos(angle) * distance);
}

function gatherPose(kind: "mine", t: number): Pose {
    const keys = GATHER_STROKES[kind];
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t)));
    // A blow accelerates into the target; everything else eases.
    return lerpPose(a.pose, b.pose, b.blow ? k * k : smooth(k));
}

/** A shot's kick: the muzzle flips up (radians) and the stock jolts back (tiles) at full recoil. [design] */
const CROSSBOW_KICK = { pitch: 0.16, back: 0.05 };

/**
 * The drawn arrow's (or loaded bolt's) line crosses the line of sight this far ahead (tiles), so
 * from the eye it points straight into the reticule; a shot closes onto its true flight over the
 * same distance. [design]
 */
export const ARROW_CONVERGE = 8;
/** How long (s) the last nocked arrow or loaded bolt's position counts as where a shot leaves. */
const NOCK_MEMORY = 0.15;

/** Crossfade between animation layers, and the slower settle back to the idle pose. */
const BLEND = 0.1;
const BLEND_TO_IDLE = 0.25;
/** Visual freeze of the blade when a strike lands, seconds at full strength. [design] */
const HITSTOP = 0.07;
/** Camera shake on impact, radians at full strength, and how fast it dies out (1/s). [design] */
const IMPACT_SHAKE = 0.012;
const SHAKE_DECAY = 14;
/**
 * A blow taken on the held item (a blocked strike, a blocked parry, the blade meeting a guard): it
 * rattles in the grip (tiles, radians of twist), knocked back towards the player (tiles), dying away
 * (1/s). [design]
 */
export const CLASH_RATTLE = 0.01;
export const CLASH_TWIST = 0.07;
export const CLASH_KNOCK = 0.035;
export const CLASH_DECAY = 8;
/** Tremble of the blade while a charged power attack is held, tiles. [design] */
const CHARGE_TREMBLE = 0.004;

/** How far a put-away item drops (tiles), comes back (tiles) and tips back (radians). [design] */
export const LOWER_DROP = 0.55;
const LOWER_BACK = 0.1;
const LOWER_TILT = 0.7;

/** Third person: idle this long (seconds), the guard is lowered to an at-ease hold over RELAX_BLEND. [design] */
export const RELAX_AFTER = 2;
export const RELAX_BLEND = 0.6;
/** Third person: crossfade between body layers, and from a finished swing back to the guard (seconds). [design] */
const BODY_BLEND = 0.12;
const BODY_RECOVER = 0.35;

/** Camera rotation offsets (radians) the swing adds on top of the player's view. */
export type ViewOffset = { pitch: number; yaw: number; roll: number };

/**
 * The Dark Messiah quick strike each game quick strike plays (A cuts left to right, B right to
 * left, moves.ts), and that clip's own contact window as fractions of it (the first-person
 * animations' ray events). The pairs chain: each ends where the other starts.
 */
const QUICK_CLIPS: Record<keyof typeof DM_CLIPS, Record<"A" | "B", { clip: number; on: number; off: number }>> = {
    sword: { A: { clip: 1, on: 0.2 / 0.4, off: 0.333 / 0.4 }, B: { clip: 4, on: 0.2 / 0.367, off: 0.333 / 0.367 } },
    daggers: { A: { clip: 1, on: 0.1 / 0.267, off: 0.233 / 0.267 }, B: { clip: 0, on: 0.067 / 0.233, off: 0.2 / 0.233 } },
    staff: { A: { clip: 2, on: 0.733, off: 0.867 }, B: { clip: 1, on: 0.8, off: 0.967 } },
};

/** Fastest a quick strike's run-up and recovery play (×), so they keep their natural speed. [design] */
const QUICK_PLAY_RATE = 1.3;

/**
 * Time in the clip (seconds, of `length`) at `t` seconds into the game's swing: the clip's contact
 * window [on, off] (fractions of it) plays exactly during the swing's hit window, and the run-up
 * and recovery around it play at about their natural speed, starting partway into the clip's
 * wind-up when the game's is shorter (a long staff wind-up would otherwise race).
 */
function warp(t: number, swing: { on: number; off: number }, clip: { on: number; off: number }, length: number): number {
    const contactOn = clip.on * length;
    const contactOff = clip.off * length;
    if (t <= swing.on) {
        return Math.max(contactOn * (1 - t / Math.max(1e-6, swing.on)), contactOn - (swing.on - t) * QUICK_PLAY_RATE);
    }
    if (t <= swing.off) {
        return contactOn + ((t - swing.on) / Math.max(1e-6, swing.off - swing.on)) * (contactOff - contactOn);
    }
    return Math.min(length, contactOff + (t - swing.off) * QUICK_PLAY_RATE);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const PITCH_AXIS = new THREE.Vector3(1, 0, 0);
function lerpPose(a: Pose, b: Pose, t: number): Pose {
    const s = smooth(Math.min(1, Math.max(0, t)));
    return { pos: a.pos.clone().lerp(b.pos, s), quat: a.quat.clone().slerp(b.quat, s) };
}

/**
 * Turns the held weapon about the projectile's back end `back` (the archer's anchor, the bolt's
 * nock) so the projectile, from `back` to `front` (weapon space), points along the line of sight,
 * crossing it ARROW_CONVERGE tiles ahead; `weight` 0 leaves the pose as it is.
 */
function aimAlong(pose: Pose, back: THREE.Vector3, front: THREE.Vector3, weight: number): Pose {
    if (weight <= 0) {
        return pose;
    }
    const nock = back.clone().applyQuaternion(pose.quat).add(pose.pos);
    const current = front.clone().sub(back).applyQuaternion(pose.quat).normalize();
    const wanted = new THREE.Vector3(0, 0, -ARROW_CONVERGE).sub(nock).normalize();
    const turn = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(current, wanted), weight);
    return {
        pos: pose.pos.clone().sub(nock).applyQuaternion(turn).add(nock),
        quat: turn.multiply(pose.quat),
    };
}

/** A crossbow shot's recoil (0..1): the muzzle flips up about the grip and the stock jolts back. */
function kickBack(pose: Pose, recoil: number): Pose {
    if (recoil <= 0) {
        return pose;
    }
    const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), CROSSBOW_KICK.pitch * recoil);
    return {
        pos: pose.pos.clone().add(new THREE.Vector3(0, 0, CROSSBOW_KICK.back * recoil)),
        quat: flip.multiply(pose.quat),
    };
}

/**
 * A repeater's lever stroke (`slide` 0..1, the magazine pushed forward): the stock rocks against the
 * shoulder as the handle is thrown forward and hauled back, the muzzle dipping. [design]
 */
const LEVER_ROCK = { pitch: -0.05, roll: 0.035, drop: 0.012 };

function workLever(pose: Pose, slide: number): Pose {
    if (slide <= 0) {
        return pose;
    }
    const rock = new THREE.Quaternion().setFromEuler(new THREE.Euler(LEVER_ROCK.pitch * slide, 0, LEVER_ROCK.roll * slide));
    return {
        pos: pose.pos.clone().add(new THREE.Vector3(0, -LEVER_ROCK.drop * slide, 0)),
        quat: rock.multiply(pose.quat),
    };
}

const clipLength = (clip: DmClip) => (clip.frames - 1) / clip.fps;

/** The clip's pose at `time` seconds, held at the ends or looped. */
function sample(clip: DmClip, time: number, loop = false): Pose {
    const last = clip.frames - 1;
    let f = time * clip.fps;
    f = loop && last > 0 ? ((f % last) + last) % last : Math.min(last, Math.max(0, f));
    const i = Math.min(Math.floor(f), Math.max(0, last - 1));
    const j = Math.min(i + 1, last);
    const k = f - i;
    const d = clip.data;
    const a = i * 7;
    const b = j * 7;
    const pos = new THREE.Vector3(d[a], d[a + 1], d[a + 2]).lerp(new THREE.Vector3(d[b], d[b + 1], d[b + 2]), k);
    const quat = new THREE.Quaternion(d[a + 3], d[a + 4], d[a + 5], d[a + 6]).slerp(
        new THREE.Quaternion(d[b + 3], d[b + 4], d[b + 5], d[b + 6]),
        k,
    );
    return { pos, quat };
}

/** Poses tried when finding where a lodged blade points at the trunk. [design] */
const LODGE_SEARCH_STEPS = 48;

/**
 * A blade stopped dead `time` seconds in: the contact pose moved by the Blender clip for what
 * stopped it (LodgeClip.ts): lodged in a trunk, or knocked back off an enemy's guard.
 */
function lodgedPose(contact: Pose, lodged: NonNullable<MeleeController["lodged"]>): Pose {
    const clip = lodged.by === "guard" ? BLOCKED_CLIP : LODGE_CLIP;
    const f = Math.min(clip.length - 1, Math.max(0, lodged.time * LODGE_FPS));
    const i = Math.min(Math.floor(f), clip.length - 2);
    const k = f - i;
    const [ax, ay, az, aqx, aqy, aqz, aqw] = clip[i];
    const [bx, by, bz, bqx, bqy, bqz, bqw] = clip[i + 1];
    const offset = new THREE.Vector3(ax, ay, az).lerp(new THREE.Vector3(bx, by, bz), k);
    const turn = new THREE.Quaternion(aqx, aqy, aqz, aqw).slerp(new THREE.Quaternion(bqx, bqy, bqz, bqw), k);
    return { pos: contact.pos.clone().add(offset), quat: contact.quat.clone().multiply(turn) };
}

const powerDir = (move: MoveDef): PowerDirection => (move.id.split("_")[1] as PowerDirection | undefined) ?? "default";

/** A power attack's clip: the sword family's standing one is two slashes (DoubleSlash.ts). */
function powerClip(family: keyof typeof DM_CLIPS, dir: PowerDirection): DmClip {
    return family === "sword" && dir === "default" ? DOUBLE_SLASH_CLIP : DM_CLIPS[family].power[dir];
}

/**
 * The clip one swing plays at `elapsed` seconds into its timeline: quick strikes play their
 * paired Dark Messiah strike warped onto the hit window, the rest their own layer end to end.
 * Also the Dark Messiah quick strike index (-1 otherwise), for its end layer.
 */
function swingClip(
    family: keyof typeof DM_CLIPS,
    swing: NonNullable<MeleeController["swing"]>,
    elapsed: number,
): { clip: DmClip; time: number; quick: number } {
    const clips = DM_CLIPS[family];
    const { move, timeline } = swing;
    const total = Math.max(1e-6, timeline.windup + timeline.active + timeline.recovery);
    if (move.kind === "quick") {
        const pair = QUICK_CLIPS[family][move.id.endsWith("B") ? "B" : "A"];
        const clip = clips.quick[pair.clip];
        const window = { on: timeline.windup, off: timeline.windup + timeline.active };
        return { clip, time: warp(Math.min(elapsed, total), window, pair, clipLength(clip)), quick: pair.clip };
    }
    const clip = move.kind === "power" ? powerClip(family, powerDir(move)) : clips[move.kind];
    return { clip, time: (Math.min(elapsed, total) / total) * clipLength(clip), quick: -1 };
}

/** What the weapon is playing this frame: a clip at a time, under a key that changes with the layer. */
type Layer = { key: string; clip: DmClip; time: number; loop?: boolean };

export class WeaponView {
    private readonly holder = new THREE.Group();
    /** 0..1 through a skilling tool swing (raking), or undefined. */
    private skillSwing: number | undefined;
    /** 0..1 how far the held item is put away (picking a pocket). */
    private lowered = 0;
    /** What a held fishing tool is doing, or undefined. */
    private toolMotion: ToolMotion | undefined;
    /** How far a rod is raised for reeling (radians), eased. */
    private reelLift = 0;
    /** How far the view is into the gathering stroke pose (0..1), and the stroke last shown. */
    private gatherWeight = 0;
    private gatherLast: { kind: "mine"; t: number } = { kind: "mine", t: 1 };
    /** How far the grip is moved clear of the view for a wound-up power attack (0..1). */
    private clearWeight = 0;
    private readonly models = new Map<string, THREE.Object3D>();
    private readonly loading = new Set<string>();
    private current: THREE.Object3D | undefined;
    private currentId = "";
    /** The held bow's string and nocked arrow, when its model has one. */
    private bowString: BowString | undefined;
    /** The held crossbow's string and bolt, when its model has one. */
    private crossbowRig: CrossbowRig | undefined;
    private readonly lastArrowHead = new THREE.Vector3();
    private sinceNocked = Infinity;
    /** Added to the first-person camera's rotation: the view following the swing and shaking on impact. */
    readonly viewOffset: ViewOffset = { pitch: 0, yaw: 0, roll: 0 };
    /** Seconds the drawn swing runs behind the real one (hit-stop); it catches up at double speed. */
    private lag = 0;
    private freeze = 0;
    private shake = 0;
    private clashing = 0;
    private clock = 0;

    private pose: Pose | undefined;
    private layerKey = "";
    /** Seconds since the current layer started. */
    private layerTime = 0;
    private blendFrom: Pose | undefined;
    private blendTime = 0;
    private blendLength = BLEND;
    private swingRef: unknown;
    private swingCount = 0;
    /** The lodge last drawn, and the moment of its swing the blade is held at (contactElapsed). */
    private lodgeRef: unknown;
    private lodgeElapsed = 0;
    /** The quick strike that last played, to pick the combo end layer. */
    private lastQuick = -1;
    /** Third person: the body's pose last drawn, the layer it belongs to, and the crossfade into it. */
    private bodyPose: BodyPose | undefined;
    private bodyKey = "";
    private bodyBlendFrom: BodyPose | undefined;
    private bodyBlendTime = 0;
    private bodyBlendLength = BODY_BLEND;
    /** The swing the body is playing and the pose it started from. */
    private bodySwingRef: unknown;
    private bodySwingStart: BodyPose | undefined;
    /** Seconds the body has stood idle in its guard (it relaxes after RELAX_AFTER). */
    private idleFor = 0;
    /** Third person: where the free hand goes, in the body's view frame; undefined to leave it animated. */
    private offHand: THREE.Vector3 | undefined;
    /** Seconds into the spell cast gesture (CastGesture), and how hard the spell kicks. */
    private castTime = Infinity;
    private castStrength = 1;
    constructor(
        private readonly camera: THREE.Camera,
        private readonly baseUrl: string,
        /**
         * Third person: the body's view frame (Avatar.viewFrame), set like the first-person camera, so the
         * held item takes the same poses there and the body's hand follows it.
         */
        private readonly bodyAim?: THREE.Object3D,
        /** The model of a weapon exported from the cache, undefined for other weapons. */
        private readonly loadCacheModel?: (weaponId: string) => Promise<THREE.Object3D> | undefined,
        /**
         * Avatar.bodyFrame: in first person the held item is kept out of the torso in it (TorsoClearance)
         * when looking down. With `bodyAim`, which stands for the camera there.
         */
        private readonly bodyFrame?: THREE.Object3D,
    ) {
        this.holder.rotation.order = "YXZ";
        camera.add(this.holder);
    }

    private modelFor(weapon: WeaponDef): THREE.Object3D {
        let model = this.models.get(weapon.id);
        if (!model && weapon.id === UNARMED.id) {
            // Fists: nothing is drawn in the hand.
            model = new THREE.Group();
            this.models.set(weapon.id, model);
        }
        if (!model) {
            model = createPlaceholderWeapon(weapon);
            this.models.set(weapon.id, model);
            const cacheModel = this.loadCacheModel?.(weapon.id);
            if (cacheModel) {
                cacheModel
                    .then((loaded) => this.replaceModel(weapon.id, loaded))
                    .catch((e) => console.warn(`Cache weapon ${weapon.id} could not be loaded`, e));
            } else {
                this.tryLoadGltf(weapon);
            }
        }
        return model;
    }

    /** Swaps a weapon's placeholder for its loaded model, on screen too if it is held. */
    private replaceModel(id: string, model: THREE.Object3D): void {
        const old = this.models.get(id);        this.models.set(id, model);
        if (old && old === this.current) {
            this.attach(model);
        }
    }

    private tryLoadGltf(weapon: WeaponDef): void {
        if (this.loading.has(weapon.id)) {
            return;
        }
        this.loading.add(weapon.id);
        const url = `${this.baseUrl}models/weapons/${weapon.id}.glb`;
        void (async () => {
            const response = await fetch(url);
            const type = response.headers.get("content-type") ?? "";
            if (!response.ok || type.includes("text/html")) {
                return;
            }
            const gltf = await new GLTFLoader().parseAsync(await response.arrayBuffer(), "");
            this.replaceModel(weapon.id, gltf.scene);
        })().catch((e) => console.warn(`Weapon model ${url} could not be loaded`, e));
    }

    private attach(model: THREE.Object3D): void {
        this.current?.removeFromParent();
        this.current = model;
        const bowString = model.getObjectByName("bow_string");
        this.bowString = bowString instanceof BowString ? bowString : undefined;
        const rig = model.getObjectByName("crossbow_rig");
        this.crossbowRig = rig instanceof CrossbowRig ? rig : undefined;
        this.holder.add(model);
    }

    /**
     * World position of the nocked arrow's (or loaded bolt's) head the last time it was ready on
     * the weapon, where a shot is seen to leave it; undefined when none has been ready lately.
     */
    launchPoint(out: THREE.Vector3): THREE.Vector3 | undefined {
        return this.sinceNocked <= NOCK_MEMORY ? out.copy(this.lastArrowHead) : undefined;
    }

    private recordLaunchPoint(ready: boolean, dt: number): void {
        if (ready && (this.bowString || this.crossbowRig)) {
            this.holder.updateWorldMatrix(true, true);
            if (this.bowString) this.bowString.arrowHead(this.lastArrowHead);
            else this.crossbowRig?.boltHead(this.lastArrowHead);
            this.sinceNocked = 0;
        } else {
            this.sinceNocked += dt;
        }
    }

    /**
     * World position of the far end of the held model (a fishing rod's tip): models follow the
     * weapon contract, grip at the origin and blade along +Y. Undefined when nothing is drawn.
     */
    tipPoint(out: THREE.Vector3): THREE.Vector3 | undefined {
        const model = this.current;
        if (!model || !this.holder.visible) return undefined;
        const length = typeof model.userData.tipLength === "number" ? model.userData.tipLength : 0.8;
        this.holder.updateWorldMatrix(true, false);
        return out.set(0, length, 0).applyMatrix4(this.holder.matrixWorld);
    }

    /**
     * World position of the held item's grip (the contract's origin, where the hand closes);
     * undefined when nothing is drawn.
     */
    gripPoint(out: THREE.Vector3): THREE.Vector3 | undefined {
        if (!this.holder.visible || !this.holder.parent) return undefined;
        this.holder.updateWorldMatrix(true, false);
        return out.setFromMatrixPosition(this.holder.matrixWorld);
    }

    /** A blow met the held item: it rattles in the hand and the view shudders a little. 0..1. */
    clash(strength: number): void {
        this.clashing = Math.max(this.clashing, strength);
        this.shake = Math.max(this.shake, strength * 0.4);
    }

    /** A melee strike landed: the blade stalls in the target for a moment and the view jolts. 0..1. */
    impact(strength: number): void {
        this.freeze = Math.max(this.freeze, HITSTOP * strength);
        this.shake = Math.max(this.shake, strength);
    }

    /** Sets what the held tool is doing (fishing, mining) for the next update; undefined when idle. */
    setToolMotion(motion: ToolMotion | undefined): void {
        this.toolMotion = motion;
    }

    /** A fishing tool's pose: its rest pose turned about the grip by the current motion. */
    private toolPose(hold: "rod" | "tool", dt: number): Pose {
        const rest = hold === "rod" ? ROD_REST : TOOL_REST;
        const m = this.toolMotion;
        let pitch = 0;
        let yaw = 0;
        let rise = 0;
        let reach = 0;
        // The rod comes up while the fish is fought, higher while the reel is held.
        const lift = m?.kind === "reel" ? (m.holding ? 0.5 : 0.28) : 0;
        this.reelLift += (lift - this.reelLift) * Math.min(1, 8 * dt);
        if (m && (m.kind === "cast" || m.kind === "scoop" || m.kind === "stab")) {
            ({ pitch, rise, reach } = stroke(STROKES[m.kind], m.t));
        } else if (m?.kind === "bite") {
            // The tip snatched down in jerks.
            pitch = -0.08 + 0.05 * Math.sin(m.t * 45);
        } else if (m?.kind === "reel") {
            // The fish pulling against the rod.
            pitch = 0.04 * Math.sin(m.t * 23) + 0.03 * Math.sin(m.t * 7.7);
            yaw = 0.09 * Math.sin(m.t * 1.9) + 0.03 * Math.sin(m.t * 5.3);
        } else {
            // Holding still: a slow breathing bob.
            pitch = 0.02 * Math.sin(this.clock * 1.3);
        }
        pitch += this.reelLift;
        const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, "YXZ"));
        return {
            pos: rest.pos.clone().add(new THREE.Vector3(0, rise, -reach)),
            quat: turn.multiply(rest.quat),
        };
    }

    /** Sets the skilling swing phase for the next update; undefined when not skilling. */
    setSkillSwing(phase: number | undefined): void {
        this.skillSwing = phase;
    }

    /** How far the held item is put away for the next update: 0 held, 1 lowered out of view. */
    /** A spell was cast: the hands thrust it out (CastGesture). `strength` ~1, more for bigger spells. */
    cast(strength = 1): void {
        this.castTime = 0;
        this.castStrength = strength;
    }

    setLowered(amount: number): void {
        this.lowered = amount;
    }

    update(
        melee: MeleeController,
        mode: "first" | "third",
        visible: boolean,
        kick?: KickController,
        extra: {
            dt?: number;
            /** 0..1 how far into the draw the bow is held (the view pose). */
            bowDraw?: number;
            /** String pull, 1 at full draw (BowController.stringPull). */
            bowString?: number;
            /** An arrow is on the string. */
            arrowNocked?: boolean;
            /**
             * The held crossbow's reload and recoil (CrossbowController), each 0..1; a repeater's
             * magazine slide (its lever stroke) and the bolt being dropped into its magazine.
             */
            crossbow?: { lowered: number; cocked: number; boltSeat: number; recoil: number; slide?: number; loading?: number };
            blocking?: boolean;
            /** A shield is held: the third-person weapon waits beside it (BodySwings.guardPose). */
            shield?: boolean;
            /** The held shield is blocking: the third-person weapon is drawn back (BodySwings.shieldBlockPose). */
            shieldBlocking?: boolean;
        } = {},
    ): void {
        const dt = extra.dt ?? 0;
        this.clock += dt;
        this.castTime += dt;
        if (this.freeze > 0) {
            this.freeze = Math.max(0, this.freeze - dt);
            this.lag += dt;
        } else {
            this.lag = Math.max(0, this.lag - dt);
        }
        this.viewOffset.pitch = this.viewOffset.yaw = this.viewOffset.roll = 0;
        const weapon = melee.weapon;
        if (weapon.id !== this.currentId) {
            this.currentId = weapon.id;
            this.attach(this.modelFor(weapon));
        }
        const firstPerson = mode === "first";
        const parent = firstPerson ? this.camera : this.bodyAim;
        if (!parent || !visible) {
            this.holder.visible = false;
            this.offHand = undefined;
            this.sinceNocked = Infinity;
            return;
        }
        this.holder.visible = true;
        // Effect faces draw over everything only in first person; seen from outside, the body hides them.
        this.holder.traverse((o) => {
            const want = (firstPerson ? o.userData.overlayMaterial : o.userData.depthMaterial) as THREE.Material | undefined;
            if (want && (o as THREE.Mesh).material !== want) (o as THREE.Mesh).material = want;
        });
        this.bowString?.update(extra.bowString ?? 0, extra.arrowNocked ?? false);
        const crossbow = extra.crossbow ?? { lowered: 0, cocked: 0, boltSeat: 0, recoil: 0 };
        this.crossbowRig?.update(crossbow.cocked, crossbow.boltSeat, crossbow.slide ?? 0, crossbow.loading ?? 0);
        const ready = this.crossbowRig ? crossbow.boltSeat >= 1 : (extra.arrowNocked ?? false);
        if (this.holder.parent !== parent) {
            parent.add(this.holder);
        }
        let pose: Pose;
        let offHand: THREE.Vector3 | undefined;
        if (weapon.family === "bow") {
            pose = lerpPose(BOW_REST, BOW_DRAWN, extra.bowDraw ?? 0);
            if (this.bowString && extra.arrowNocked) {
                const weight = smooth(Math.min(1, Math.max(0, extra.bowDraw ?? 0)));
                pose = aimAlong(pose, this.bowString.nock, this.bowString.arrowRest, weight);
            }
        } else if (weapon.family === "crossbow") {
            pose = lerpPose(CROSSBOW_AIM, CROSSBOW_RELOAD, crossbow.lowered);
            if (this.crossbowRig) {
                pose = aimAlong(pose, this.crossbowRig.boltNock, this.crossbowRig.boltFront, 1 - smooth(crossbow.lowered));
            }
            pose = kickBack(pose, crossbow.recoil);
            pose = workLever(pose, crossbow.slide ?? 0);
        } else if (!firstPerson && !this.current?.userData.hold && this.toolMotion?.kind !== "mine" && this.gatherWeight === 0) {
            // Third person: the body's own holds and swings (BodySwings), not the view model's.
            // (Fishing tools and mining strokes keep their first-person poses.)
            const body = this.animateBody(dt, melee, extra.blocking ?? false, extra.shield ?? false, extra.shieldBlocking ?? false);
            pose = { pos: body.pos, quat: body.quat };
            offHand = body.offHand;
        } else {
            pose = this.animate(dt, weapon.family, melee, extra.blocking ?? false);
            const charging = melee.chargedMove !== undefined && !extra.blocking;
            this.clearWeight = charging ? Math.min(1, this.clearWeight + dt / CLEAR_BLEND) : Math.max(0, this.clearWeight - dt / CLEAR_BLEND);
            if (this.clearWeight > 0) {
                pose = { pos: pose.pos.clone().lerp(clearOfView(pose.pos), smooth(this.clearWeight)), quat: pose.quat };
            }
            // A fishing tool takes its own pose unless it is being swung or used to block; a
            // pickaxe mining takes its stroke. (An axe chops with its attack swings.)
            const hold = this.current?.userData.hold as "rod" | "tool" | undefined;
            const m = this.toolMotion;
            const gathering = m?.kind === "mine";
            if (gathering) this.gatherLast = { kind: "mine", t: m.t };
            // Into and out of the stroke pose smoothly, never snapping from an attack or to idle.
            this.gatherWeight = gathering ? Math.min(1, this.gatherWeight + dt / GATHER_BLEND) : Math.max(0, this.gatherWeight - dt / GATHER_BLEND);
            if (this.gatherWeight > 0) {
                const stroke = gatherPose(this.gatherLast.kind, gathering ? this.gatherLast.t : 1);
                pose = lerpPose(pose, stroke, smooth(this.gatherWeight));
            } else if (hold && !melee.swing && !melee.chargedMove && !extra.blocking) {
                pose = this.toolPose(hold, dt);
            }
            if (!firstPerson) {
                // Third person: held by the body, not floating at the eyes inside the head.
                pose = heldToolPose(pose.pos, pose.quat, this.bodyAim?.rotation.x ?? 0);
            }
        }
        const cast = castFrame(castStyle(weapon.family, weapon.id === UNARMED.id), this.castTime, this.castStrength);
        if (cast) {
            // Casting: both hands thrust the spell out over whatever they were doing. The keys are
            // in the eye frame, which both the camera and the body's view frame are.
            const w = cast.weight;
            pose = { pos: pose.pos.clone().lerp(cast.grip, w), quat: cast.quat ? pose.quat.clone().slerp(cast.quat, w) : pose.quat };
            offHand = (offHand ?? OFF_HAND_REST).clone().lerp(cast.offHand, w);
            if (firstPerson) {
                this.viewOffset.pitch += cast.viewPitch;
                this.viewOffset.roll += cast.viewRoll;
            }
        }
        this.offHand = offHand;
        if (kick?.active && firstPerson) {
            pose = lerpPose(pose, KICK_ASIDE, Math.min(1, (kick.elapsed ?? 0) / 0.1));
        }
        this.holder.position.copy(pose.pos);
        this.holder.quaternion.copy(pose.quat);
        const pitch = this.bodyAim?.rotation.x ?? 0;
        if (firstPerson && weapon.family !== "bow" && weapon.family !== "crossbow" && heldPitch(pitch) !== pitch) {
            // Looking far down, the item stays out in front of the chest rather than following the
            // eyes down into it: posed for the view at heldPitch, turned about the eyes. (Bows and
            // crossbows aim along the line of sight.)
            const turn = new THREE.Quaternion().setFromAxisAngle(PITCH_AXIS, heldPitch(pitch) - pitch);
            this.holder.position.applyQuaternion(turn);
            this.holder.quaternion.premultiply(turn);
        }
        if (this.skillSwing !== undefined) {
            // A tool swing (raking): tip forward and down once per tool cycle.
            const s = Math.sin(Math.PI * this.skillSwing);
            this.holder.rotateX(-0.9 * s);
            this.holder.position.y -= 0.04 * s;
        }
        if (this.lowered > 0) {
            // Put away: dropped below the view, tip falling back towards the player. [design]
            this.holder.position.y -= LOWER_DROP * this.lowered;
            this.holder.position.z += LOWER_BACK * this.lowered;
            this.holder.rotateX(LOWER_TILT * this.lowered);
        }
        this.recordLaunchPoint(ready, dt);
        if (this.freeze > 0) {
            // Stuck in the target: a fine judder rather than a dead stop.
            this.holder.position.x += Math.sin(this.clock * 190) * 0.004;
            this.holder.position.y += Math.cos(this.clock * 170) * 0.004;
        } else if (melee.isCharging) {
            // Muscles straining against the held power attack.
            this.holder.position.x += Math.sin(this.clock * 31) * CHARGE_TREMBLE;
            this.holder.position.y += Math.sin(this.clock * 23 + 1) * CHARGE_TREMBLE;
        }
        if (this.clashing > 1e-3) {
            const a = this.clashing;
            this.holder.position.x += Math.sin(this.clock * 95) * CLASH_RATTLE * a;
            this.holder.position.y += Math.cos(this.clock * 83) * CLASH_RATTLE * a;
            this.holder.position.z += CLASH_KNOCK * a;
            this.holder.rotateZ(Math.sin(this.clock * 77) * CLASH_TWIST * a);
            this.clashing *= Math.exp(-CLASH_DECAY * dt);
        } else {
            this.clashing = 0;
        }
        if (firstPerson && this.bodyAim && this.bodyFrame && this.current && this.lowered < 1) {
            // Keep the item out of the torso with the hand on its grip (the holder's origin): moved
            // ahead near the grip, a long one tilted about it (less as it is put away, when it drops
            // out of view on purpose).
            const weight = 1 - this.lowered;
            const model = this.current;
            const viewPoints = () => {
                this.holder.updateMatrix();
                const toView = this.holder.matrix.clone().multiply(model.matrix);
                return heldPoints(model).map((p) => p.clone().applyMatrix4(toView));
            };
            const shift = new THREE.Vector3();
            const tilt = new THREE.Quaternion();
            if (weapon.family !== "bow" && weapon.family !== "crossbow") {
                // Not drawn back into the face either (a bow's string and a crossbow's stock are held
                // there on purpose, aimed along the line of sight).
                eyeClearance(viewPoints(), this.holder.position, shift, tilt);
                this.holder.quaternion.premultiply(new THREE.Quaternion().slerp(tilt, weight));
                this.holder.position.addScaledVector(shift, weight);
            }
            clearWeapon(viewPoints(), this.holder.position, this.bodyAim, this.bodyFrame, shift, tilt);
            this.holder.position.addScaledVector(shift, weight);
            this.holder.quaternion.premultiply(new THREE.Quaternion().slerp(tilt, weight));
        }
        // Impact jolt: a quick decaying shudder of the view.
        if (this.shake > 1e-3) {
            const a = this.shake * IMPACT_SHAKE;
            this.viewOffset.pitch += Math.sin(this.clock * 70) * a;
            this.viewOffset.yaw += Math.cos(this.clock * 55) * a * 0.6;
            this.viewOffset.roll += Math.sin(this.clock * 45) * a * 0.5;
            this.shake *= Math.exp(-SHAKE_DECAY * dt);
        } else {
            this.shake = 0;
        }
    }

    /**
     * World position the free (left) hand should reach for (a third-person guard or swing, or a
     * spell cast in either view), or undefined when it should hang as animated.
     */
    offHandPoint(out: THREE.Vector3): THREE.Vector3 | undefined {
        if (!this.offHand || !this.holder.visible || !this.holder.parent) return undefined;
        return this.holder.parent.localToWorld(out.copy(this.offHand));
    }

    /**
     * Third person: the body's hold or swing for the melee state (BodySwings), crossfading when it
     * changes. A swing starts from whatever was drawn, so combos flow from one strike into the next.
     */
    private animateBody(dt: number, melee: MeleeController, blocking: boolean, shield: boolean, shieldBlocking: boolean): BodyPose {
        const pitch = this.bodyAim?.rotation.x ?? 0;
        const guard = () => guardPose(pitch, smooth(Math.min(1, Math.max(0, (this.idleFor - RELAX_AFTER) / RELAX_BLEND))), shield);
        const startOf = (swing: unknown) => {
            if (swing !== this.bodySwingRef) {
                this.bodySwingRef = swing;
                this.bodySwingStart = this.bodyPose ?? guard();
                this.lag = this.freeze = 0;
            }
            return this.bodySwingStart!;
        };
        this.idleFor += dt;
        let key: string;
        let pose: BodyPose;
        const lodged = melee.lodged;
        const swing = melee.swing;
        const charging = melee.chargedMove;
        if (blocking) {
            key = "block";
            pose = blockPose(pitch);
        } else if (shieldBlocking && !swing && !lodged && !charging) {
            key = "shieldBlock";
            pose = shieldBlockPose(pitch);
        } else if (lodged) {
            // Stopped where the blade met the trunk or a guard: the swing held at that moment.
            key = "swing";
            const start = this.bodySwingStart ?? guard();
            pose = swingPose(lodged.swing.move, lodged.swing.timeline, lodged.swing.elapsed, start, pitch);
        } else if (swing) {
            key = "swing";
            const start = startOf(swing);
            // Hit-stop: the drawn swing runs `lag` behind the real one, as in first person.
            pose = swingPose(swing.move, swing.timeline, Math.max(0, swing.elapsed - this.lag), start, pitch);
        } else if (charging) {
            key = "charge";
            pose = chargePose(charging, melee.phase === "charged" ? 1 : melee.chargeProgress, pitch);
        } else {
            key = "guard";
            pose = guard();
        }
        if (key !== "guard") this.idleFor = 0;
        if (key !== this.bodyKey) {
            // A swing starts from what was drawn, so it needs no crossfade of its own.
            this.bodyBlendFrom = key === "swing" ? undefined : this.bodyPose;
            this.bodyBlendTime = 0;
            this.bodyBlendLength = this.bodyKey === "swing" && key === "guard" ? BODY_RECOVER : BODY_BLEND;
            this.bodyKey = key;
            if (key !== "swing") this.bodySwingRef = undefined;
        }
        if (this.bodyBlendFrom) {
            this.bodyBlendTime += dt;
            if (this.bodyBlendTime >= this.bodyBlendLength) {
                this.bodyBlendFrom = undefined;
            } else {
                pose = lerpBodyPose(this.bodyBlendFrom, pose, smooth(this.bodyBlendTime / this.bodyBlendLength));
            }
        }
        this.bodyPose = pose;
        return pose;
    }

    /** Plays Dark Messiah's first-person layer for the melee state, crossfading when the layer changes. */
    private animate(dt: number, family: keyof typeof DM_CLIPS, melee: MeleeController, blocking: boolean): Pose {
        this.layerTime += dt;
        const layer = this.layer(family, melee, blocking);
        if (layer.key !== this.layerKey) {
            this.layerKey = layer.key;
            this.layerTime = 0;
            if (this.pose) {
                this.blendFrom = this.pose;
                this.blendTime = 0;
                this.blendLength = layer.key === "idle" ? BLEND_TO_IDLE : BLEND;
            }
            if (layer.key.startsWith("charged") || layer.key === "end" || layer.key === "parry") {
                layer.time = 0;
            }
        }
        let pose = sample(layer.clip, layer.time, layer.loop);
        if (melee.lodged && !blocking) {
            pose = lodgedPose(pose, melee.lodged);
        }
        if (this.blendFrom) {
            this.blendTime += dt;
            if (this.blendTime >= this.blendLength) {
                this.blendFrom = undefined;
            } else {
                pose = lerpPose(this.blendFrom, pose, this.blendTime / this.blendLength);
            }
        }
        this.pose = pose;
        return pose;
    }

    /**
     * The moment of a lodged swing at which the drawn blade's tip points the way the attack ray met
     * the trunk, so the head is seen stopped at the bark: the clips' contact windows only roughly
     * follow the ray's sweep. Searched around the hit window; across it for a horizontal ray, up
     * and down for a vertical one.
     */
    private contactElapsed(family: keyof typeof DM_CLIPS, lodged: NonNullable<MeleeController["lodged"]>): number {
        const { swing, dir } = lodged;
        const rays = swing.timeline.rays;
        const ray = rays.find((r) => swing.elapsed >= r.on && swing.elapsed <= r.off) ?? rays[0];
        const total = swing.timeline.windup + swing.timeline.active + swing.timeline.recovery;
        const span = ray.off - ray.on;
        const from = Math.max(0, ray.on - span);
        const to = Math.min(total, ray.off + span);
        const length = typeof this.current?.userData.tipLength === "number" ? this.current.userData.tipLength : 0.8;
        const angle = (x: number, y: number, z: number) => (ray.vertical ? Math.atan2(y, Math.hypot(x, z)) : Math.atan2(x, z));
        // View space is +z forward; the camera's is −z.
        const want = angle(dir.x, dir.y, dir.z);
        const tip = new THREE.Vector3();
        let best = swing.elapsed;
        let bestOff = Infinity;
        for (let i = 0; i <= LODGE_SEARCH_STEPS; i++) {
            const e = from + ((to - from) * i) / LODGE_SEARCH_STEPS;
            const { clip, time } = swingClip(family, swing, e);
            const pose = sample(clip, time);
            tip.set(0, length, 0).applyQuaternion(pose.quat).add(pose.pos);
            const off = Math.abs(angle(tip.x, tip.y, -tip.z) - want);
            if (off < bestOff) {
                bestOff = off;
                best = e;
            }
        }
        return best;
    }

    private layer(family: keyof typeof DM_CLIPS, melee: MeleeController, blocking: boolean): Layer {
        const clips = DM_CLIPS[family];
        if (blocking) {
            const enter = clipLength(clips.parryIn);
            return this.layerKey === "parry" && this.layerTime >= enter
                ? { key: "parry", clip: clips.parry, time: this.layerTime - enter, loop: true }
                : { key: "parry", clip: clips.parryIn, time: this.layerKey === "parry" ? this.layerTime : 0 };
        }
        const lodged = melee.lodged;
        if (lodged) {
            // Stopped where the blade met the trunk or the enemy's guard: the same layer as the
            // swing, so it stops dead there rather than blending; the pull back to the guard blends
            // from the clip's end.
            if (lodged !== this.lodgeRef) {
                this.lodgeRef = lodged;
                this.lodgeElapsed = this.contactElapsed(family, lodged);
            }
            const { clip, time } = swingClip(family, lodged.swing, this.lodgeElapsed);
            return { key: `swing${this.swingCount}`, clip, time };
        }
        const swing = melee.swing;
        if (swing) {
            if (swing !== this.swingRef) {
                // A new swing: any stall from the last one is dropped.
                this.swingRef = swing;
                this.swingCount++;
                this.lag = this.freeze = 0;
            }
            // The drawn swing runs `lag` behind the real one, so a landed blow stalls the blade
            // (hit tracing is unaffected).
            const { clip, time, quick } = swingClip(family, swing, Math.max(0, swing.elapsed - this.lag));
            this.lastQuick = quick;
            return { key: `swing${this.swingCount}`, clip, time };
        }
        const charging = melee.chargedMove;
        if (charging) {
            const dir = powerDir(charging);
            if (melee.phase === "charged") {
                return { key: `charged_${dir}`, clip: clips.charged[dir], time: this.layerTime, loop: true };
            }
            const clip = clips.windup[dir];
            return { key: `windup_${dir}`, clip, time: melee.chargeProgress * clipLength(clip) };
        }
        const end = melee.phase === "end" ? clips.end[this.lastQuick] : undefined;
        if (end) {
            return { key: "end", clip: end, time: this.layerTime };
        }
        return { key: "idle", clip: clips.idle, time: 0 };
    }
}
