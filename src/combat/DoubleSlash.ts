import * as THREE from "three";

import { DM_CLIPS, DmClip } from "./DmKeyframes";

/**
 * The sword family's standing power attack in first person (swords, axes, clubs: every weapon of
 * the "sword" family): two slashes, there and back. [design]
 *
 * Dark Messiah's own standing power attack is one slash, from high right to low left, then a slow
 * return to the guard. Here the slash is cut off where it ends at the left, and the left-to-right
 * quick strike (whose wind-up starts from about that pose) follows straight on, then the blade
 * eases back to the guard. Built from the decoded clips at load, at their 30 fps.
 *
 *   frames 0-9    the slash (the power clip's frames 0-9: its hit window is frames 4-7)
 *   frames 10-22  the backhand: the quick strike's frames 0-12, its first BRIDGE frames eased in
 *                 from the slash's last pose; its hit window is the quick clip's frames 6-10
 *   frames 23-30  back to the guard (the idle pose)
 */
const FPS = 30;
/** Frames of the power clip kept: the slash and its stop at the left. */
const SLASH_FRAMES = 10;
/** Frames of the backhand eased in from where the slash stopped. */
const BRIDGE = 3;
/** Frames from the end of the backhand back to the guard. */
const RETURN_FRAMES = 8;
/** The left-to-right quick strike (moves.ts quick_A, WeaponView QUICK_CLIPS) and its contact frames. */
const BACK_CLIP = 1;
const BACK_ON = 6;
const BACK_OFF = 10;

type Frame = { pos: THREE.Vector3; quat: THREE.Quaternion };

function frameOf(clip: DmClip, f: number): Frame {
    const d = clip.data;
    const a = Math.min(clip.frames - 1, Math.max(0, f)) * 7;
    return {
        pos: new THREE.Vector3(d[a], d[a + 1], d[a + 2]),
        quat: new THREE.Quaternion(d[a + 3], d[a + 4], d[a + 5], d[a + 6]),
    };
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function mix(a: Frame, b: Frame, t: number): Frame {
    return { pos: a.pos.clone().lerp(b.pos, t), quat: a.quat.clone().slerp(b.quat, t) };
}

function build(): DmClip {
    const clips = DM_CLIPS.sword;
    const slash = clips.power.default;
    const back = clips.quick[BACK_CLIP];
    const frames: Frame[] = [];
    for (let f = 0; f < SLASH_FRAMES; f++) frames.push(frameOf(slash, f));
    const stop = frames[frames.length - 1];
    for (let f = 0; f < back.frames; f++) {
        const pose = frameOf(back, f);
        frames.push(f < BRIDGE ? mix(stop, pose, smooth((f + 1) / (BRIDGE + 1))) : pose);
    }
    const end = frames[frames.length - 1];
    const guard = frameOf(clips.idle, 0);
    for (let k = 1; k <= RETURN_FRAMES; k++) frames.push(mix(end, guard, smooth(k / RETURN_FRAMES)));
    const data = new Float32Array(frames.length * 7);
    frames.forEach((fr, i) => {
        // Keep neighbouring quaternions in one hemisphere so sampling slerps the short way.
        if (i > 0) {
            const prev = frames[i - 1].quat;
            if (prev.dot(fr.quat) < 0) fr.quat.set(-fr.quat.x, -fr.quat.y, -fr.quat.z, -fr.quat.w);
        }
        data.set([fr.pos.x, fr.pos.y, fr.pos.z, fr.quat.x, fr.quat.y, fr.quat.z, fr.quat.w], i * 7);
    });
    return { fps: FPS, frames: frames.length, data };
}

/** The two-slash clip, played end to end over the move's timeline (WeaponView swingClip). */
export const DOUBLE_SLASH_CLIP: DmClip = build();

/**
 * Its timing in seconds, for the move's rays (moves.ts): the clip's length, and the backhand's hit
 * window. The slash's hit window is the power clip's own (0.133-0.233 s).
 */
export const DOUBLE_SLASH_TIME = {
    total: (DOUBLE_SLASH_CLIP.frames - 1) / FPS,
    backOn: (SLASH_FRAMES + BACK_ON) / FPS,
    backOff: (SLASH_FRAMES + BACK_OFF) / FPS,
};
