# Combat research: Jedi Knight II sabers and weapons, Quake 3 railgun

Researched 2026-12-11.

> **LICENSING NOTE.** The Jedi Knight II: Jedi Outcast source and the Quake III Arena source
> are both released under the **GNU GPL v2**. Octabrix must stay a clean reimplementation.
> This doc therefore records only **behaviour, state-machine descriptions and numeric
> constants**, with file:line citations so they can be checked. It contains no source code
> blocks. Identifiers such as `LS_A_T2B` are quoted only to make the citations easy to follow.
> When implementing, work from this doc. Do not copy code out of the GPL trees. Where this doc
> says "not found", that means the source does not show it. Nothing has been filled in from
> memory.

## Sources and versions used

- **JK2**: `github.com/TriForceX/JK2SourceCode`, shallow-cloned and read only (nothing built
  or run). The repo holds three releases: `jk2-1.02-src`, `jk2-1.03-src`, `jk2-1.04-src`. Each
  has an SP tree (`code/`) and an MP tree (`CODE-mp/`). **Everything below is from the
  multiplayer 1.04 tree, `jk2-1.04-src/CODE-mp/game/`**, unless marked otherwise. Paths below
  are relative to that folder.
- **Quake 3**: `github.com/id-Software/Quake-III-Arena` (GPL release, point 1.32). Single files
  were fetched from `code/game/` and `code/cgame/`. Paths below are written `q3:game/...` and
  `q3:cgame/...`.
- **Units.** Both games use "quake units" (u). A JK2 player box is 30 u wide and 64 u tall
  (mins z -24, maxs z 40, `bg_public.h:33-34`). The default view height is 36 u. Gravity is
  800 u/s² (`bg_public.h:16`) and the normal jump velocity is 225 u/s (`bg_public.h:21`). For
  Octabrix, pick one scale factor (e.g. *player height in Octabrix units / 64*) and multiply
  every distance and speed below by it. Times and damage carry over unchanged.
- JK2 player health is 100. In MP the saber "fireTime" is a nominal 100 ms (`bg_weapons.c`
  WP_SABER entry). Real swing timing comes from animation lengths.

---

## 1. JK2 saber system

### 1.1 Stances ("saber styles")

- There are three styles: `FORCE_LEVEL_1` fast (blue), `FORCE_LEVEL_2` medium (yellow) and
  `FORCE_LEVEL_3` strong (red), stored in `ps.fd.saberAnimLevel`.
- **Cycling**: the style command goes 1→2→3→1. It is capped by the player's Saber Offense rank
  `FP_SABERATTACK` (`g_cmds.c:2144-2147`). If the player is mid-swing (`weaponTime > 0`), the
  change is queued until the swing ends, so it cannot cause odd chaining (`g_cmds.c:2165-2170`).
  `w_force.c:4382-4388` clamps the style to the offense rank.
- **Animation sets.** Each attack/start/return/transition move has one base animation. For
  style N the code adds `(N-1) * SABER_ANIM_GROUP_SIZE` to it, giving the A1/A2/A3 sets
  (`bg_saber.c:1905-1910`; group size defined at `anims.h:1366`). Readies, parries, knockaways,
  broken parries, reflects and specials have **only one set**, shared by all styles.
- **Speed.** Swing durations come from the animation data (`animation.cfg` frame counts and
  rates). **That file is not in this repo, so per-style swing durations were not found.** The
  only speed scaling in code is that **transition** animations play ×1.5 in fast style and
  ×0.75 in strong style (`bg_panimate.c:1021-1040`). The damage-ramp code applies the same
  scaling when it measures animation length (`w_saber.c:1245-1296`).
- Idle stance animation: fast uses `BOTH_SABERFAST_STANCE`, medium `BOTH_STAND2`, strong
  `BOTH_SABERSLOW_STANCE` (`bg_pmove.c:147-160`).

### 1.2 Damage per style (blade on body)

All of this is in `CheckSaberDamage`, `w_saber.c:1417-2170`.

| Style  | Normal swing | Special moves | Back attacks |
|--------|--------------|---------------|--------------|
| Fast   | **35** flat (`SABER_HITDAMAGE`, `w_saber.c:445`, `:1614`) | Lunge: ramp 2..30, peak at 30% through the animation (`:1606`) | ramp 2..30 (`:1610`) |
| Medium | **60** flat (`:1598`) | Flip stab/slash: ramp 2..80, peak 50% (`:1590`) | ramp 2..25 (`:1594`) |
| Strong | **ramp 2..120, peak 50%** (`:1569`) | Jump "death from above": ramp 2..180, peak 65% (`:1574`) | ramp 2..30 (`:1578`) |

- **Damage ramp** (`G_GetAttackDamage`, `w_saber.c:1245-1295`). Let L be the animation length,
  after the transition-speed factor. Let R be the time remaining in the torso animation. The
  peak is at `P = L·(1 − peakFraction)`. The factor is `R/P`. If that is above 1, it is
  reflected as `2 − R/P`. Damage = `max·factor`, clamped to `[min, max]`. The result is a
  triangle: damage is low early and late in the swing and reaches its maximum at
  `peakFraction` of the way through.
- **Special-move adjustments** (`w_saber.c:1626-1660`). Specials are always **unblockable**,
  and they also clear the attacker's own blocked state.
  - Jump attack: +5.
  - Flip attacks: +5. Damage is forced to 2 if it is ≤40, or if ≤40% of the animation remains.
  - Lunge: +2. Damage is forced to 2 if ≤40% of the animation remains.
  - Back attacks: no bonus.
  - (There is a generic +20 branch, but every special move is handled by an earlier branch,
    so it never runs.)
- **Victim and attacker multipliers**, in order:
  - Server cvar `g_saberDamageScale`, default 1 (`g_main.c:171`).
  - Jedi Master gametype attacker: ×2.
  - Victim with **no Saber Offense rank** ("non-Jedi"): ×1.5 (`w_saber.c:1772-1779`).
  - Victim **holding a saber** (blocked or not): ×0.7 if damage is exactly 35, otherwise ×0.5.
    Unblockable attacks skip this (`w_saber.c:1781-1793`).
  - Victim in an AT-ST: ×0.1.
- **Idle/touch damage**: if the blade touches someone while not in an attacking state, it does
  **1** damage (`SABER_NONATTACK_DAMAGE`, `w_saber.c:1242`). Touch damage repeats at most every
  `g_saberDmgDelay_Idle` = **350 ms** (`g_main.c:264`). It does not hurt teammates unless
  `g_friendlySaber` is set (`w_saber.c:1693-1699`).
- **Re-hit rate for real attacks**: after a damaging body hit, the attacker's
  `saberAttackWound` is set to now + **100 ms** (`w_saber.c:1817`). Attack damage needs
  `saberAttackWound < now` (`:1556`). So one attacker lands at most one damaging hit per 100 ms
  (strong back attacks "can hit multiple times" for this reason, see the comment at `:1578`).
  After any saber-on-saber contact it is set to now + `g_saberDmgDelay_Wound` (default 0,
  `w_saber.c:2167`, `g_main.c:265`).
- **Saber knockback is off by default.** G_Damage multiplies saber knockback by
  `g_saberDmgVelocityScale`, default 0 (`g_combat.c:3117-3120`, `g_main.c:263`).

### 1.3 How a hit is detected (blade sweep)

- **The blade** is a 40 u segment from the hilt bolt along the blade axis (`w_saber.c:2969`;
  also the comment "40 == saber length" at `:3217`). A separate server entity, a 32 u cube
  (`SABER_BOX_SIZE` 16, `w_saber.c:7`, `:160-161`) placed at blade mid-point (+20 u,
  `:2975`), has `CONTENTS_LIGHTSABER`. Other blades and projectiles collide with this entity.
  The blade is sampled once per server game frame in `WP_SaberPositionUpdate`
  (`w_saber.c:2809+`), and last frame's base and tip are kept (`lastSaberBase/Tip`,
  `:3317-3318`).
- **Trace shape**: fast style traces a box of ±`g_saberBoxTraceSize` = ±2 u
  (`g_main.c:165`). The comment says this is because fast style "doesn't get updated so often".
  Medium and strong trace a zero-width line, unless `g_saberAlwaysBoxTrace` is set
  (`w_saber.c:1454-1470`). Per-poly Ghoul2 collision exists but is off by default
  (`g_saberGhoul2Collision 0`, `g_main.c:162`).
- **Order of traces per frame** with `g_saberInterpolate 1`, the default (`w_saber.c:3132-3305`):
  1. **Saber first.** All living players' body contents are removed for a moment, so the
     first trace can only hit other blades (`g_saberTraceSaberFirst 1`, `g_main.c:159`,
     `w_saber.c:3141-3163`). Blade-on-blade contact therefore takes priority over
     blade-on-body.
  2. Trace the current blade, base to tip.
  3. If that misses, run a short "interpolated" trace near the base. Up to 4 extra tries
     extend it by 8 u each (`w_saber.c:1474-1530`). The author's own comment calls this "better
     than nothing".
  4. If that also misses, and the saber is in an attack or transition, and the blade's angle
     changed by less than 180° on every axis, trace **one** intermediate 40 u blade. It sits
     half-way between last frame's and this frame's angles, based at the mid-point of the two
     hilt positions (`w_saber.c:3189-3243`). A finer subdivision is present but commented out
     because it cost too many traces.
  5. If the saber-only pass missed, repeat everything with the full mask (bodies, world, shot
     contents).
- **Port note**: this is a coarse sweep with one intermediate sample. Octabrix should do better
  for little cost: treat the blade at t0 and t1 as a quad (base0, tip0, tip1, base1),
  subdivide it into k segments (k from angular delta / 15° or so), and test each segment
  against capsules or boxes. See section 5.

### 1.4 The saber move state machine

**Move table** (`saberMoveData`, `bg_saber.c:100-251`). Each move has: an animation, a start
quadrant and end quadrant, animation flags, blend time, a **blocking class** (`BLK_NO`,
`BLK_TIGHT` or `BLK_WIDE`), a `chain_idle` move (next move if attack is released), a
`chain_attack` move (next move if attack is held), and a trail length. There are 8 quadrants:
`Q_BR, Q_R, Q_TR, Q_T, Q_TL, Q_L, Q_BL, Q_B`.

Move families:

| Family | Count | Blocking | Purpose |
|---|---|---|---|
| Ready / Draw / Putaway | 3 | Ready `BLK_WIDE`, others `BLK_NO` | idle |
| **Attacks** `A_*` | 7 directional + 7 special | `BLK_TIGHT` | TL→BR, L→R, BL→TR, BR→TL, R→L, TR→BL, T→B; specials: back stab, back attack, crouch back attack, lunge, jump attack, flip stab, flip slash |
| **Starts** `S_*` | 7 | `BLK_TIGHT` | wind-up from ready into each attack |
| **Returns** `R_*` | 7 | `BLK_TIGHT` | from attack end back to ready |
| **Transitions** `T1_*` | 42 | `BLK_NO` | from any quadrant to any other start quadrant, used for chaining (`chain_attack` = the attack that starts there) |
| **Bounces** `B1_*` | 7 | `BLK_NO` | attack knocked straight back |
| **Deflects** `D1_*` | 8 | `BLK_NO` | attack slid off at an angle |
| **Reflected / "broken attack"** `V1_*` | 8 | `BLK_NO` | attacker knocked away by a knockaway |
| **Broken parries** `H1_*` | 6 | `BLK_NO` | defender's parry smashed |
| **Knockaways** `K1_*` | 5 | `BLK_WIDE` | defender knocks the attack away |
| **Parries** `P1_*` | 5 (top, UR, UL, LR, LL) | `BLK_WIDE` | blocking a saber |
| **Reflects** | 5 | `BLK_WIDE` | blocking a projectile (same animations as parries, longer trail) |

**Choosing an attack from movement keys** (`PM_SaberAttackForMovement`, `bg_saber.c:1184-1300`):

| Keys held while attacking | Attack |
|---|---|
| right + forward | TL→BR |
| right + back | BL→TR (uppercut) |
| right only | L→R |
| left + forward | TR→BL |
| left + back | BR→TL (uppercut) |
| left only | R→L |
| forward only | T→B (overhead), unless a special applies (see 1.7) |
| back only | T→B, or a back attack if someone is behind |
| none | T→B (MP uses no random attack, to avoid client/server prediction mismatch, `:1286-1294`) |

**Sequencing** (`PM_SaberAnimTransitionAnim`, `bg_saber.c:355-512`, and
`PM_WeaponLightsaber`, `:1310-1883`):

- From Ready, an attack first plays its **Start** move (`:358-372`).
- When an attack ends:
  - attack released → its **Return** move, then Ready (`:1683-1686`);
  - attack held and a new direction chosen → if the new attack's start quadrant equals the old
    attack's end quadrant, go straight into it. Otherwise play the **Transition** from the old
    end quadrant to the new start quadrant (`transitionMove[from][to]`, `:255-321`), then the
    attack.
  - the same attack again → a transition from end to start, unless the "kata" is done (below),
    in which case it returns first (`:401-413`).
- A started swing must finish: a Start always continues into its Attack, and a Transition
  always continues into its `chain_attack` (`:1679-1691`, `:1753-1760`).
- The next move is not taken until `weaponTime` (= the remaining torso animation time) reaches 0
  (`:1715-1719`, `:1871`). So input during a swing only picks the **next** move.
- `saberAttackChainCount` goes up on every attack move and resets to 0 on Ready or flip
  specials. It is capped at 16 for network packing (`bg_saber.c:1890-1903`).

**Kata (chain length) limits** (`PM_SaberKataDone`, `bg_saber.c:663-732`). When a chain is
"done", the next attack becomes a Return to Ready.

- **Strong**:
  - Done if count > rand(2..3).
  - Otherwise, if count > 0, the angle between the old end quadrant and the new start quadrant
    (`saberMoveTransitionAngle`, `:586-652`) must be **135° to 215°**, i.e. keep the momentum.
    At exactly 180° the chain can go one more swing (done once count > 1). Other angles in
    that range allow two more (done once count > 2).
- **Medium**: done if count > rand(2..5).
- **Fast and medium spinning moves** (the six non-overhead attacks): tolerance is 5 for fast,
  3 otherwise. Past it, the chain ends when rand(1..count) > tolerance.
- Strong style also slows movement during transitions (see 1.8).

**Reacting to a block result** (`PM_WeaponLightsaber`, `bg_saber.c:1468-1608`). The server
sets `ps.saberBlocked`, then pmove reacts:

- `BLOCKED_BOUNCE_MOVE`: the server has already replaced `saberMove` with a deflect,
  knockaway or broken-attack move. Pmove plays it and locks `weaponTime` to its length.
- `BLOCKED_PARRY_BROKEN`: play the broken-parry version of the current parry
  (`PM_BrokenParryForParry`, `:998-1022`; Ready maps to the bottom broken parry), locked for
  its length. **A broken parry can only go back to Ready** (`:1761-1764`).
- `BLOCKED_ATK_BOUNCE`: if the attacker **holds attack**, they get a transition from the
  bounced move's start quadrant to the quadrant their keys now choose. If that is the same
  quadrant, a random different one is picked. This lets a player turn a bounce into a quick
  redirect. If attack is not held, they play a return to Ready (`:1513-1555`).
- `BLOCKED_UPPER_RIGHT`, `..._LEFT`, `LOWER_*`, `TOP`: play a parry. `*_PROJ` variants play a
  reflect. A parry or reflect lasts **`SABER_BLOCK_DUR` = 150 ms** (`bg_public.h:775`,
  `bg_saber.c:1592-1596`).
- **Riposte**: from a parry or reflect, attacking goes straight into the attack that matches
  the parry's end quadrant, with no start move (`bg_saber.c:1735-1757`).
- After a bounce or a broken attack with no direction held, the move falls back to the
  bounce's `chain_attack` or `chain_idle`. A move that would repeat the blocked attack is
  swapped for the bounce's default chain (`:1776-1780`).

### 1.5 Blocking and parrying (automatic)

There is **no block button** in JK2 MP. Blocking is automatic, decided by `WP_SaberCanBlock`
(`w_saber.c:3586-3765`). A player blocks only if **all** of these hold:

- They are not in an attack move, and not "attacking" (attack move + firing state + not
  already blocked). Mid-animation they must be in Ready, or already in a parry/reflect, or
  already have a block result pending. Knockaways and broken parries cannot block
  (`:3600-3618`, `:3684-3693`).
- The saber is drawn and **not thrown**, the weapon is the saber, it is not being raised, and
  the player is not in a force-hand gesture (`:3619-3711`).
- **They are not holding the attack button** (`:3646-3650`). Holding attack trades defence
  for offence.
- The per-projectile block cooldown `saberBlockTime` has expired (`:3707`).
- They have **Saber Defense rank ≥ 1**. Rank 0 never auto-blocks (`:3739-3742`).
- The hit point is **in front** within a cone set by Saber Defense rank. `InFront` is a dot
  product in the horizontal plane, `dot(flatDirToPoint, flatForward) > threshold`
  (`w_force.c:37-53`). The thresholds (`w_saber.c:3715-3755`) are:

| Defense rank | Threshold vs projectile | Half-angle | vs saber swing or thrown saber (−0.25) | Half-angle |
|---|---|---|---|---|
| 1 | 0.90 | ≈26° | 0.65 | ≈49° |
| 2 | 0.60 | ≈53° | 0.35 | ≈70° |
| 3 | 0.05 | ≈87° | −0.20 | ≈102° |

The two −0.25 penalties never stack. A thrown saber is passed as `attackStr` 8, which the code
converts to a "thrown" flag and resets `attackStr` to 0 (`:3594-3598`), so only the thrown
penalty applies. A swung saber gets only the "blocking a saber" penalty (`:3746-3753`).
Lower threshold means a wider cone.

**Choosing the parry quadrant** (`WP_SaberBlockNonRandom`, `w_saber.c:3437-3508`). The hit
point is compared with the defender's **eye** (origin + view height), using a flat right-dot:

- above eye: right-dot > 0.3 → upper-right; < −0.3 → upper-left; otherwise top;
- 0 to 20 u below eye: same, with ±0.1 thresholds;
- lower than that: lower-right if right-dot ≥ 0, otherwise lower-left;
- projectiles map to the matching reflect (`WP_MissileBlockForBlock`, `:3414-3435`).

(A randomised older version, `WP_SaberBlock`, `:3510-3584`, is still in the file.)

### 1.6 Saber vs saber: clashes, bounces, deflections, knockaways, broken parries

A collision happens in two ways (`CheckSaberDamage`):

- **Body hit but the victim auto-blocks** (`w_saber.c:1720-1764`): a block spark is spawned,
  the saber-lock rolls below are made, then the clash logic runs.
- **Blade hit the other blade entity** (`:1819-1863`): a clash, `sabersClashed = true`.

In both cases, if the owner of the other saber has it thrown, nothing happens (`:1867-1870`).
Then, in order (`w_saber.c:1865-2165`):

1. **Lock roll** on a clash: rand(1..20) ≤ `g_saberLockFactor` (default 6, `g_main.c:158`),
   so 30%. Only for real attacks, and only if neither side is unblockable (`:1873-1887`).
2. **Attacker deflection**: if blades clashed, the attacker is below strong style, and neither
   side is in a bounce, parry or special, call `WP_GetSaberDeflectionAngle` (`:1899-1934`):
   - If the defender is in Ready: no deflection yet. Later steps may make them parry, and the
     check is tried again.
   - Otherwise, compare the attacker's start quadrant with the defender's end quadrant,
     mirrored left/right because the two face each other (`w_saber.c:961-1093`). If the
     quadrants are equal, or one apart (50% chance), and the defender's style ≥ the
     attacker's: **bounce straight back** (`BLOCKED_ATK_BOUNCE`).
   - Otherwise the attack **slides off**. New quadrant = attack end + ceil(half the difference
     to the defender's quadrant), never equal to the original start quadrant. The attacker
     plays the matching `D1_*` deflect (`BLOCKED_BOUNCE_MOVE`).
3. **Knockaway** (`w_saber.c:1938-1979`): the defender knocks the attack away, the defender
   plays a `K1_*` knockaway, and the attacker plays a `V1_*` "broken attack". It needs a real
   attack, no specials on either side, and no offence result already. Probability:
   - attacker below strong: 70% (30% if step 2 had to retry);
   - or 10% if the defender uses strong style;
   - **and** the defender must be in strong style, or have Saber Defense 3 and win a random roll.
4. **Strong attacks break parries** (`w_saber.c:1980-2004`): if the attacker is strong style
   (or the move is unblockable), and the defender is in a parry, and defender's Saber Defense
   rank < attacker's style (or equal and rand(1..10) ≥ style×1.5, or unblockable): the
   **defender's parry breaks** (`BLOCKED_PARRY_BROKEN`).
5. Strong attacker vs strong defender in a parry: the attacker bounces or deflects (step 2's
   logic, `:2005-2029`).
6. **Both attacking**: both bounce (`BLOCKED_ATK_BOUNCE` on both, `:2030-2047`).
7. **Ordinary block** (`w_saber.c:2068-2163`), if no defence has happened yet:
   - defender not attacking → defender plays a parry (quadrant per 1.5);
   - defender attacking with a **lower** style, or the same style and a 20% roll → defender
     is given a parry which is then **crushed** into a broken parry;
   - same style otherwise → both bounce;
   - defender attacking with a **higher** style → **attacker** goes into a broken attack
     (`BLOCKED_PARRY_BROKEN`);
   - unblockable attacks always crush the parry.

Summary of the matchups: strong beats fast/medium in direct exchanges and breaks parries.
Fast and medium attacks get deflected or bounced. Equal styles bounce off each other. Players
with high Saber Defense, or using strong style, get knockaways that leave the attacker open.

### 1.7 Special moves

All specials are **unblockable** (`w_saber.c:1626-1629`) and play on the whole body
(`bg_saber.c:1939-1947`).

| Move | Style | Trigger | Motion | Source |
|---|---|---|---|---|
| **Lunge** `A_LUNGE` | fast | on ground, **crouched**, forward + attack, `weaponTime ≤ 0` | sets forward velocity to 150 u/s | `bg_saber.c:1235-1242`, `:1136-1148` |
| **Back stab** `A_BACKSTAB` | fast | back + attack, and a **player** is found by a 30×30×16 box trace 128 u straight behind | none | `:1024-1051`, `:1246-1270` |
| **Back attack** `A_BACK` / `A_BACK_CR` (crouched or crouch held) | medium, strong | same trigger as back stab | none | `:1254-1263` |
| **Flip over** `A_FLIP_STAB` or `A_FLIP_SLASH` (50/50) | medium | (a) forward + attack while moving up > 100 u/s within 32 u of the ground; or (b) **jump pressed during the first 500 ms of a medium attack**. Both need a player within 200 u in front (box trace). | horizontal velocity 50 u/s forward; vertical 400 + 1.5 × (target height − own height), clamped to [200, 400] if the target is not higher, else [100, 400] | `:1053-1134`, `:1222-1233`; `bg_pmove.c:1180-1212` |
| **Death from above** `A_JUMP_T__B_` | strong | jump pressed during the first 500 ms of a strong attack, **while holding forward and attack**, within 32 u of the ground | forward 300 u/s, up 280 u/s | `bg_saber.c:1150-1166`; `bg_pmove.c:1217-1229` |

- **Force jump: not required in MP 1.04.** These checks use the ordinary jump input and never
  test the Force Jump (`FP_LEVITATION`) rank (`bg_pmove.c:1180-1233`). Force Jump only sets
  how high a held jump goes (`forceJumpHeight` 32/96/192/384 u by rank, `bg_pmove.c:131-137`).
- Fall damage is suppressed for the jump specials because they record the take-off height
  (`PM_SetForceJumpZStart`, `bg_saber.c:1087`, `:1159`).
- Rolls cannot start during an attack, a start or a spin (`bg_pmove.c:1806-1811`).

### 1.8 Movement while swinging

Speed multipliers applied in `bg_pmove.c:4202-4256`:

| Situation | Fast | Medium | Strong |
|---|---|---|---|
| Attacking while moving **backwards** | ×0.75 | ×0.60 | ×0.45 |
| Spinning attack animation | ×0.5 | ×0.5 | ×0.3 |
| Attacking (other directions) | ×1.0 | ×0.85 | ×0.55 |
| Strong-style **transition** | n/a | n/a | ×0.4 backwards, ×0.6 otherwise |

- When the player is not moving, not ducked, on the ground and not in a jump, flip, roll or
  knockdown, attack animations play on the legs too, rooting the player visually
  (`bg_saber.c:1952-1966`). When moving, attacks are torso-only over the run cycle.

### 1.9 Saber locks

**Only in duels.** Both players must be in a private duel with each other, or the gametype must
be `GT_TOURNAMENT`, and `g_saberLocking` must be 1 (`w_saber.c:584-609`).

- **Preconditions** (`w_saber.c:611-663`): height difference ≤ 16 u; both on the ground;
  distance between 8 u and 80 u; neither in a special jump, roll, force gesture or crouch;
  **each in front of the other** with dot > 0.4.
- **Which lock** depends on the current animations (`w_saber.c:665-912`): a top-down attack
  gives the top lock (`BF2LOCK` vs `BF1LOCK`). Diagonal or horizontal attacks meeting a
  matching attack or parry give clockwise or counter-clockwise circle locks. Failing a match,
  there is a 1-in-11 chance of a random lock (`:907-910`).
- **When locks are rolled**:
  - body-hit-but-blocked: if the defender's Saber Offense rank exceeds the attacker's by more
    than 1, roll rand(1..10) < 2×lockFactor (always true at the default 6); otherwise
    rand(1..20) < lockFactor, 25% (`w_saber.c:1731-1763`);
  - clash: rand(1..20) ≤ lockFactor, 30% (`:1877`).
  - A lock is not entered if the defender is idle in the world (`G_ClientIdleInWorld`).
- **Setup** (`WP_SabersCheckLock2`, `w_saber.c:448-582`):
  - both are snapped to an ideal distance, 32 u for the top lock and 48 u for circle locks
    (`:442-443`); the attacker moves half the error, the defender the rest;
  - both face each other and their velocities are zeroed;
  - the lock animation is frozen at its middle frame;
  - lock lasts **10 s** at most (`saberLockTime`, `:543`);
  - pushing is disabled for a random **1–3 s** (`weaponTime`, `:546`).
- **Struggle** (`g_active.c:1353-1364`, `bg_saber.c:869-982`):
  - each fresh attack press adds 1 to `saberLockHits`, and every 3 presses gives one "advance";
  - an advance moves your lock animation frame by **(Saber Offense rank + 1)** frames toward
    your winning end, and the opponent's frame is mirrored;
  - the opponent sometimes gets a pain event;
  - you win when your frame reaches the end of the animation.
- **Resolution** (`PM_SaberLockBreak`, `bg_saber.c:739-866`):
  - **Win**:
    - the winner plays a follow-through (a strong overhead after a top lock, or a circle-break);
    - the **loser is knocked down** for 1100 ms (`:811`) and thrown away at 8×40 = **320 u/s**
      horizontal and **100 u/s** up (`:805-819`);
    - after circle locks the loser is also put into a broken parry;
    - the winner gets kill credit for 5 s (`otherKiller`).
    - The code shows no direct damage on a lock win.
  - **No winner**: the lock times out, distance leaves 8–80 u, or something interrupts the
    animation. Both are pushed apart at 4×40 = **160 u/s** horizontal and **150 u/s** up
    (`:826-842`).
  - Both get `weaponTime = 0` and all lock state is cleared.

### 1.10 Saber throw

- **Trigger**: alt-attack, if `weaponTime < 1`, `saberCanThrow` is set, and Force ≥ the throw
  cost: **20 Force** at ranks 1–3 (`bg_pmove.c:84`, `:105`, `:126`). Not allowed with
  Ysalamiri (`bg_saber.c:1397-1412`). The thrower plays a "saber pull" torso animation the
  whole time (`:1414-1419`).
- **Flight** (`w_saber.c:2982-3075`, `saberFirstThrown` `:2674-2806`):
  - launched along the view at **400 u/s** (`:3057`), spinning **800°/s** in yaw;
  - collision box 48×48×16 (±24, ±24, ±8, `:3049-3050`);
  - Ranks 2–3 re-aim the saber toward the crosshair at **500 u/s**: every 400 ms at rank 2
    (trace against world only), every 100 ms at rank 3 (trace hits players, so it homes onto
    whoever you look at) (`:2759-2799`).
  - Max range: **700 u × throw rank** (`:2672`, `:2752`).
- **Return** (`saberBackToOwner`, `w_saber.c:2519-2636`). The saber returns when:
  - alt is released after ≥ 500 ms;
  - **6 s** pass;
  - it hits something (`thrownSaberTouch`);
  - it is blocked;
  - range is exceeded;
  - the thrower loses throw ability.
  Return speed is **700 u/s**. Rank 3 holding attack gives **1200 u/s**, re-aimed every 50 ms
  (otherwise 200 ms). The saber is caught within 32 u. The next throw is possible 300 ms after
  the catch (`:2611`, also 500 ms on forced returns).
- **Damage** (`saberCheckRadiusDamage`/`CheckThrownSaberDamaged`, `w_saber.c:2182-2373`):
  - every think, any client within **50 u** takes **30** damage (`SABER_THROWN_HIT_DAMAGE`,
    `:2177`); the radius is 30 u on the way back when the saber is within 512 u of the owner;
  - there must be a clear trace from the saber to the target;
  - non-client damageable entities take 5;
  - each hit or block makes the thrower wait **500 ms** before the next one
    (`saberAttackWound`);
  - the victim can auto-block it (rules in 1.5), which sends it back;
  - `SABER_THROWN_RETURN_HIT_DAMAGE` (5) is defined but unused for clients;
  - Jedi Master: ×2.
- If the owner dies, or the saber is orphaned, it drops as a "dead saber": a gravity object
  that bounces half (12 bounces) and disappears after 4 s (`MakeDeadSaber`, `:2447-2517`).

### 1.11 Blaster-bolt deflection by saber

In `G_MissileImpact`, `g_missile.c:314-497`:

- **Blockable projectiles**: everything except rockets, thermal detonators, trip mines, det
  packs, DEMP2, repeater alt and flechette alt splash (`:372-380`). Rockets are also given a
  clip mask without `CONTENTS_LIGHTSABER`, so they pass through blades (`g_weapon.c:1673`).
- There are two paths:
  - **Body hit**: the missile hits the player and `WP_SaberCanBlock(..., projectile = true)`
    passes. Only **one projectile per cooldown** can be blocked this way (`:372-381`).
  - **Blade hit**: the missile hits the saber entity itself. It is **always** deflected, even
    during the cooldown (`:446-497`).
- **Effective defence level** = Saber Defense rank, **−1 if the defender is moving up
  (jumping) or holding backward** (`:396-405`). Running forward keeps the full level.
- **Result by level** (`:408-427`):
  - **Level 1** (or 0 after the penalty): the bolt is **absorbed** (destroyed, no damage).
  - **Level 2: deflect.** Same speed. The new direction is the defender's **view direction**
    plus random ±1.0 on each axis, renormalised, so mostly random (`G_DeflectMissile`,
    `:84-130`). The deflector now owns the bolt.
  - **Level 3: reflect.** Same speed, aimed **straight back at the original shooter**, plus
    ±0.2 jitter per axis (`G_ReflectMissile`, `:17-82`). The deflector owns it. A homing
    rocket would stop homing.
- **Cooldown** after a block: `saberBlockTime = now + (350 − 100×level)` ms, i.e. 250 ms at
  level 1 and 150 ms at level 2. **Level 3 has no cooldown** (`:419-423`, `:485-489`).
- The defender's reflect animation plays via the `*_PROJ` block results (1.4).

### 1.12 Dismemberment

- Off by default: `g_dismember` 0 (`g_main.c:258`). It is a percentage chance.
- It only happens **on death by `MOD_SABER`** (`g_combat.c:2173-2176`).
- `G_CheckForDismemberment` (`g_combat.c:2855-2953`):
  - roll rand(0..100) > g_dismember → no dismemberment;
  - **the killing blow must do ≥ 20 damage**;
  - then map the hit location to a part: legs and feet → that leg; waist; right arm; right
    hand; left arm or hand → left arm; head; torso locations → a "hit quad".
  - (There is an operator-precedence bug at `:2871`, `!gGAvoidDismember != 2`, which makes that
    check always true.)
- Octabrix equivalent: pop the hit brick-limb off as a physics piece. Since bricks come apart
  naturally, this could be on by default with the same "lethal hit ≥ 20 damage" rule.

---

## 2. JK2 weapons (MP 1.04)

Weapon table: `bg_weapons.c:25-285`. Projectile code: `g_weapon.c`. Ammo maximums:
`bg_weapons.c:287-330`.

### 2.1 Common projectile behaviour

- **Spawning** (`CreateMissile`, `g_missile.c:275-312`):
  - linear trajectory (no gravity) from the weapon muzzle at the given speed;
  - **lifetime 10 s** for blaster, Bryar and rocket;
  - no bounding box unless the weapon sets one, so the projectile is a point.
  - MP 1.04 **does not use Q3's 50 ms pre-step**: the line is commented out at `:296`.
- **Muzzle offsets** (forward, right, up from the eye): blaster and Bryar 12/6/−6, rocket
  launcher 12/8/0 (`bg_weapons.c:8-23`).
- **Impact damage** goes through `G_Damage` with the missile's velocity as the knockback
  direction (`g_missile.c:505-541`). Rockets use `DAMAGE_HALF_ABSORB` (half to shields, half
  to health). Each weapon sets `dflags = DAMAGE_DEATH_KNOCKBACK`, but the impact code does not
  pass `missile->dflags` to G_Damage, so it has no effect.
- **Splash** (`G_RadiusDamage`, `g_combat.c:3582-3644`):
  - damage = `splash × (1 − dist/radius)`, where dist is measured to the **edge of the target's
    bounding box**;
  - a line-of-sight test is required (`CanDamage`);
  - the knockback direction is target-centre minus explosion point, **with +24 u added to z**,
    to lift players;
  - **the direct-hit target is excluded from splash** (`g_missile.c:563-570`).

### 2.2 Knockback formula (G_Damage)

From `g_combat.c:3094-3148`. The Quake 3 formula is the same (`q3:game/g_combat.c:897-928`).

- `knockback = min(damage, 200)`. It is 0 for `FL_NO_KNOCKBACK` entities,
  `DAMAGE_NO_KNOCKBACK`, AT-STs, or a missing direction.
- `Δv = normalize(dir) × g_knockback × knockback / mass`, where **mass = 200** and
  **`g_knockback` = 1000** (`g_main.c:221`). This is added to the victim's velocity.
  - So **Δv = 5 u/s per point of damage**, capped at 1000 u/s.
  - Examples: a 100-damage rocket gives 500 u/s; a 20-damage blaster bolt gives 100 u/s.
- Saber knockback is multiplied by `g_saberDmgVelocityScale`, which defaults to 0 (see 1.2).
- **Knockback lock**: if the victim has no movement timer, set `pm_time = clamp(2×knockback,
  50, 200)` ms with `PMF_TIME_KNOCKBACK`, so they cannot cancel the push.
- Knockback is applied **before** armour and before the **half-damage-to-self** rule
  (`g_combat.c:3273-3276`). So rocket-jumping costs half damage and gets the full push.
- This applies **even if the damage is then absorbed**.

### 2.3 E-11 blaster rifle

| | Primary | Alt fire |
|---|---|---|
| Projectile speed | **2300 u/s** (`g_weapon.c:23`) | same |
| Damage | **20** (`g_weapon.c:24`) | same |
| Spread | none (exact aim) | ±**1.6°** random in pitch and yaw (`crandom × BLASTER_SPREAD`, `g_weapon.c:22`, `:385-391`) |
| Refire | **350 ms** | **150 ms** (`bg_weapons.c:100-115`) |
| Ammo per shot | 2 | 3 |
| Ammo pool | `AMMO_BLASTER`, max **300** (shared with Bryar, `bg_weapons.c:297-300`) | |
| Size | point (no bbox) | |
| Saber interaction | **deflectable** (clip mask includes `CONTENTS_LIGHTSABER`, `g_weapon.c:327`) | |

The alt fire is the "machine-gun" mode: more than twice the rate, inaccurate, and costs more
ammo. Function: `WP_FireBlaster` / `WP_FireBlasterMissile`, `g_weapon.c:294-394`.

### 2.4 Bryar pistol (brief)

- **Primary**: 1600 u/s, **10** damage, 400 ms refire, 2 ammo (`g_weapon.c:15-16`,
  `bg_weapons.c:83-98`).
- **Alt = charge shot** (`g_weapon.c:167-228`):
  - while alt is held, 1 ammo is drained every **200 ms**, up to **1500 ms** (`bg_weapons.c:94-97`);
  - on release, `count = held / 200 ms`, clamped to 1..5;
  - damage = 10 × 1.5 for count 1, otherwise 10 × count × 1.7: **15 / 34 / 51 / 68 / 85**;
  - the projectile becomes a box of half-size 0.5 × count;
  - the charge level is sent to clients for the visual size (`s.generic1`);
  - deflectable by sabers.

### 2.5 Merr-Sonn rocket launcher

| | Primary | Alt (homing) |
|---|---|---|
| Speed | **900 u/s** (`g_weapon.c:85`) | **450 u/s** (×0.5, `:1612-1615`) |
| Direct damage | **100** (`:86`), half-absorb | same |
| Splash | **100** damage, **160 u** radius, linear falloff, direct target excluded (`:87-88`, `:1676-1677`) | same |
| Size | ±3 u box (`:89`, `:1655-1657`) | same |
| Refire | **900 ms**, 1 rocket | **1200 ms**, 2 rockets (`bg_weapons.c:200-215`) |
| Ammo | `AMMO_ROCKETS`, max **25** (`bg_weapons.c:309-312`) | |
| Saber | **not** deflectable (`g_weapon.c:1672-1673`; excluded in `g_missile.c:373`) | |
| Lifetime | 10 s | 10 s; also removed once the target dies (see below) |

**Lock-on** (`bg_pmove.c:2847-2914`, `g_weapon.c:1617-1650`):

- Holding alt counts as "charging": the rocket fires on **release** (`bg_pmove.c:2849-2860`).
- While alt is held, a 2048 u line is traced from the muzzle each frame. If it hits **another
  client**, that client becomes the lock target and the lock timer starts.
  - Changing target is only allowed after the 500 ms "target memory" (`rocketTargetTime`)
    runs out.
  - If the trace leaves the target for less than 500 ms, the lock time is kept
    (`rocketLastValidTime`).
- On fire, lock units = `(now − lockStart) / (1200/16 ms)`, i.e. one unit per **75 ms**. The
  rocket homes if units **≥ 10, i.e. 750 ms** of lock. The comment says the client shows a
  lock at **8 units, 600 ms**, and the server wants a firmer lock (`:1627-1635`).
- The target must be alive and not a teammate. Lock state resets after every shot and when
  switching weapon (`bg_pmove.c:3644-3649`).

**Homing steering** (`rocketThink`, `g_weapon.c:1508-1600`), every **100 ms**:

- The aim point is the target's bounding-box centre.
- `dot = targetDir · currentDir`:
  - dot < 0 (target behind): turn hard sideways (current + 0.4 × right, or left), average the
    vertical component with the target direction, and **halve speed** for that step;
  - dot < 0.70: new dir = current + 0.5 × targetDir;
  - otherwise: new dir = current + 0.9 × targetDir.
- "Drunkenness" noise `crandom × random × 0.25` per axis, decaying ×0.9 per think. (`random`
  is never set in `WP_FireRocket`, so it appears to be 0 in MP.)
- **Within 128 u** of the target, the rocket is pushed down by `(1 − dist/128) × 0.6`, to hit
  the ground for splash.
- Speed is `ROCKET_VELOCITY × 0.5` = **450 u/s** (225 u/s while turning around)
  (`:1591`). The velocity vector is snapped to integers to save bandwidth.
- If the target dies, the rocket is freed **10 s later** and **stops steering at once**
  (`:1518-1523`).

---

## 3. Quake 3 railgun

Sources: `q3:game/g_weapon.c:440-560`, `q3:game/bg_pmove.c:1669-1671`,
`q3:cgame/cg_weapons.c`, `q3:cgame/cg_main.c`.

- **Damage**: **100** per target hit (×4 with Quad Damage) (`g_weapon.c:456`).
- **Refire**: **1500 ms** (`bg_pmove.c:1669-1671`). The first-person gun model shows the
  recharge: its green channel is 0 and its red and blue channels rise from 0 to 255 as
  `weaponTime/1500` falls (`cg_weapons.c:1243-1252`).
- **Hitscan with penetration** (`g_weapon.c:458-517`):
  1. Trace an 8192 u line from the muzzle (`MASK_SHOT`).
  2. If the hit entity can take damage, apply 100 damage, direction = shot forward.
  3. If the trace hit **solid world** (`CONTENTS_SOLID`), stop.
  4. Otherwise **unlink** the hit entity and trace again from the muzzle. Repeat up to
     **`MAX_RAIL_HITS` = 4** unlinked entities (`:440`), then relink them all.
  So one shot can damage up to 4 players or other damageable entities on the line, and the
  beam ends at the first solid surface.
- **Knockback**: the standard G_Damage formula (2.2). 100 damage → **500 u/s** along the beam
  direction, with a 200 ms knockback lock. Quake 3 uses the same mass 200 and `g_knockback`
  1000 (`q3:game/g_main.c:144`).
- **Impressive award** (`g_weapon.c:542-558`):
  - each shot adds its hit count to `accurateCount`, and a complete miss resets it to 0;
  - whenever `accurateCount ≥ 2`, subtract 2, add 1 to `PERS_IMPRESSIVE_COUNT`, set the
    "impressive" sprite flag (clearing other award flags), and show it for
    `REWARD_SPRITE_TIME` = **2000 ms** (`g_local.h:40`);
  - so two consecutive hitting shots earn it, and **one shot through two players** earns it at
    once.
- **Network event**:
  - the server sends one temp entity, `EV_RAILTRAIL`, at the beam end (snapped to integers,
    nudged toward the muzzle), with the start in `origin2`;
  - the start is moved 4 u right and 1 u down so the beam leaves the drawn gun
    (`g_weapon.c:519-541`);
  - the impact-normal byte is sent, or 255 means no impact effect (`SURF_NOIMPACT`).
  Clients draw everything from that one event (`cg_event.c:923-932`).
- **Trail visuals** (`CG_RailTrail`, `cg_weapons.c:215-318`):
  - **Core beam**: one `RT_RAIL_CORE` beam, start to end (start lowered 4 u). It is tinted by
    the shooter's **color1** and fades RGB linearly to 0 (`LE_FADE_RGB`, `cg_localents.c:332-347`)
    over `cg_railTrailTime` = **400 ms** by default (`cg_main.c:237`).
  - **Spiral rings**, drawn only when `cg_oldRail` is 0. **Note: the default is
    `cg_oldRail 1`** (`cg_main.c:314`), so by default the rings are off, only the core is
    drawn, and the core is lowered a further 8 u (`cg_weapons.c:267-272`). When enabled:
    - one sprite every **5 u** along the beam, starting 20 u out;
    - sprite radius 1.1, colour from **color2**;
    - each sprite is placed **4 u** from the axis, at an angle stepping 10° per sprite (36
      precomputed axes, step `ROTATION` 1), which makes a helix;
    - each drifts outward at 6 u/s;
    - each lives **600 ms + (distance along beam)/2 ms**, so the far end lingers longer, and
      scale-fades.
  - **Impact**: ring-flash model with the rail explosion shader, tinted color1, lasting
    **600 ms**; plus an energy mark decal of radius **24**, tinted color2
    (`cg_weapons.c:1780`, `:1850-1855`, `:1936-1951`).
  - The muzzle flash is tinted color1 (`cg_weapons.c:1337-1342`). The weapon light is orange,
    (1, 0.5, 0).
- **Ammo**: the weapon pickup and slug boxes each give **10** (`bg_misc.c:285-299`,
  `:452-465`).
- **Lag compensation**: vanilla Q3 has **none**. The server traces against current positions,
  so players must lead their targets by their ping. "Unlagged" was a later community mod.
  Octabrix should compensate (see 5).

---

## 4. Paintball gun: PROPOSAL (not in either game)

Nothing below comes from JK2 or Q3. It is a design proposal that uses the same conventions
(u units, G_Damage-style knockback, projectile rules from 2.1).

- **Projectile**: a sphere of radius about 1.5 u, launched at **~1400 u/s** with **gravity**
  (about 0.5× world gravity, ~400 u/s², so the arc can be read at mid range).
  - Lifetime 4 s.
  - No splash damage.
  - It hits the first surface, player, saber or brick.
- **Fire modes**:
  - primary semi-auto, 150 ms refire, ±0.5° spread;
  - alt "hopper dump", 80 ms refire, ±3° spread;
  - a hopper of 100 balls, CO₂-style, where both modes use 1 ball.
- **Damage model**. Pick per game mode:
  - *Splat* (default in deathmatch): **8** damage, knockback scaled ×0.25, so it stings but
    does not push.
  - *Tag mode*: 0 damage; a hit marks the victim "tagged" for scoring. For example, 3 tags
    within 10 s means eliminated, and tags decay.
- **Splat decals**:
  - on impact, project a splat decal (radius 6–10 u, random rotation) in the **shooter's team
    or player colour**;
  - on **bricks**, also **tint the hit brick's vertex colours** toward the paint colour,
    stored as per-brick state that is saved with the level only in a "paint persists" mode;
    this ties into the brick-building theme;
  - on **players**, put a decal on the hit body part, which fades over 20 s or is removed on
    respawn.
  - Keep a cap on the decal ring buffer (e.g. 256) for performance.
- **Sabers**: paintballs **can be deflected** by the JK2 rules in 1.11, since they act like
  blaster bolts. A deflected ball keeps its colour but is now owned by the deflector.
  Optional fun extra: the blade gets a paint smear for a few seconds.
- **Networking**: send fire events (seed, origin, direction, time). Every peer simulates the
  ballistic arc on its own, since it is deterministic. The host decides hits and sends splat
  events (brick id or player id, position, normal, colour). Brick tinting is state the host
  owns.

---

## 5. Port plan: JS / three.js, networked P2P

Assumptions, from the lobby design:

- rooms with a **host-authoritative** simulation in the host's browser;
- transport is a WebSocket relay first, WebRTC data channels later;
- clients run the same shared simulation code (the "bg_" layer).

### 5.1 Architecture

- **Shared deterministic layer**, the Octabrix version of `bg_*`. Plain JS modules with no
  three.js dependency. They hold movement, the saber move table and state machine, weapon
  timing, and the projectile trajectory functions. Host and clients run the same code, which
  is what lets JK2 predict saber moves on the client.
- **Fixed tick**: simulate at **60 Hz** (or at least 30 Hz; JK2's server ran at a coarser game
  frame). Saber sweeps are evaluated per tick using sub-segments (below), so tick rate mainly
  affects responsiveness.
- **Inputs, not states**: each client sends `{tick, buttons, move, viewAngles}` at the tick
  rate. The host simulates every player from inputs and sends snapshots (positions, saber
  move, move start tick, weaponTime, health) at 20–30 Hz, delta-compressed.
- **Randomness**: JK2 uses a server-time-seeded random inside pmove, `PM_irand_timesync`
  (`bg_saber.c:5-20`), so client and server pick the same kata outcome. Do the same: seed a
  small PRNG from `(playerId, tick)` for kata and chain rolls. The server-only rolls (lock
  chance, knockaway, deflection) stay host-side.

### 5.2 Saber

- **Data-driven move table.** Port the table in 1.4 as JSON: name, animation clip, start and
  end quadrant, blocking class, chain_idle, chain_attack. Octabrix animations are authored,
  so set durations per style. A suggested starting point, to be tuned:
  - fast: start 100 ms, attack 250 ms, return 150 ms;
  - medium: 150 / 350 / 200 ms;
  - strong: 200 / 500 / 250 ms;
  - transitions ×1.5 speed for fast and ×0.75 for strong, as in JK2.
- **Blade sweep (host)**. Each tick, take the previous and current blade segments (hilt to
  tip; Octabrix length = 40 u × scale). Build the swept quad and split it into
  `n = clamp(ceil(angleDelta / 10°), 1, 8)` segments, interpolating base and tip **in the
  hilt's local frame**, which follows the arc better than JK2's midpoint hack.
  1. Test the segments against **blade capsules first** (blade-vs-blade priority, as
     `g_saberTraceSaberFirst`).
  2. Then test them against body hitboxes: capsules per body part, or per brick-limb, which
     also gives the dismemberment part.
  3. Keep a per-attacker `attackWoundUntil` of 100 ms and a per-victim-per-swing hit set, so
     one swing cannot hit the same target twice. That is stricter than JK2, which allows a
     re-hit every 100 ms.
- **Resolution order**: run the 1.6 decision list as a pure function,
  `resolveClash(attackerState, defenderState, rng) → {attackerResult, defenderResult}`. Unit
  test it with the matchup table.
- **Auto-block**: port the 1.5 rules exactly (cone thresholds by Defense rank; blocked if
  holding attack, mid-attack or saber thrown). Octabrix has no Force ranks, so map "Saber
  Defense rank" to a per-stance or per-loadout constant. A suggestion: fast style uses
  defence 2, medium 2, strong 1, and a "beam saber" variant uses 3. Possible addition: a block
  button that raises the effective rank by 1 while held but slows movement ×0.6. (This is a
  proposal; JK2 MP has no block button.)
- **Sword vs beam saber**: same state machine. A suggested split (proposal):
  - the plain **sword** is a strong-style-only weapon: no projectile deflection (the bolt just
    hits it and is absorbed, i.e. level-1 behaviour), lower damage scale ×0.8, no throw;
  - the **beam saber** has all three styles, deflection, throw, and idle touch damage.
- **Client prediction**:
  - the local player's saber **move state**, animation and movement slowdown are predicted
    from the shared layer;
  - the client may show **predicted clash sparks** for blade-on-blade contact it sees locally;
  - **damage and block results come only from the host**;
  - when the host's `saberBlocked` result arrives (bounce, deflect, parry, broken parry), the
    client snaps its move to it. A 50–100 ms blend hides the correction.
- **Lag compensation for saber hits**:
  - the host keeps a **ring buffer of each player's hitbox and blade pose** for the last
    ~250 ms (one entry per tick);
  - when processing attacker A's sweep at tick t, rewind **other** players to the tick A was
    seeing: `t − A.interpDelay − A.rtt/2`, capped at 200 ms;
  - **blade-vs-blade clashes**: rewinding both blades to different perceived times is not
    consistent, so resolve clashes at **host present time** without rewind, and rewind only
    for blade-vs-body. This favours defenders slightly, which suits auto-block.
- **Saber locks**: only allow them when both players' RTT is below ~150 ms, or defer them. The
  mash-to-push struggle is latency-sensitive. Run it host-side: count presses per input
  packet and apply the 1.9 rules.
- **Throw**: the saber becomes a host-simulated projectile (box ±24/±24/±8 u, 400 u/s out,
  700 u/s back, 50 u hit radius, 30 damage). Clients extrapolate it from snapshots.

### 5.3 Projectiles (blaster, rockets, Bryar, paintball)

- **Fire event**: the client fires locally at once and spawns a **predicted projectile**. It
  sends `{tick, weapon, mode, origin, dir, seed}`. Alt-fire spread uses `seed`, so host and
  client agree.
- **Host**: checks the fire rate and ammo, spawns the authoritative projectile, and moves it
  forward by the shooter's latency (up to ~100 ms) so its timeline matches what the shooter
  saw. A Q3-style pre-step, but scaled to latency.
- **Reconciliation**: when the host's projectile appears in a snapshot, the client merges its
  predicted copy into it (match by `(shooterId, fireTick)`). If the host rejected the shot,
  the predicted projectile vanishes with a fizzle.
- **Hits**: projectile-vs-player is tested on the host against **current** positions. It is
  not rewound, because projectiles are slow enough that this is the expected feel in JK2/Q3.
  Impact, splash and deflection events go out reliably.
- **Deflection**: host only (rules in 1.11). The deflected projectile gets a new owner and
  direction, and the host sends a "redirect" event with the new trajectory base so clients
  re-sync.
- **Homing rocket lock**: run lock acquisition on the **client** for the HUD (the 600 ms
  display lock). The host independently keeps the shooter's aim trace from inputs and
  requires 750 ms. Steering runs on the host every 100 ms. Clients interpolate the rocket
  from snapshots and do not predict its steering.

### 5.4 Railgun (hitscan) with lag compensation

- The client draws the beam at once and sends `{tick, origin, dir, viewInterpTick}`.
- The host validates the refire time (1500 ms) and ammo. It **rewinds** all other players'
  hitboxes to the shooter's view time (capped at 200 ms), ray-casts through up to 4 targets,
  and stops at the first solid **brick or world** surface. Bricks are solid, so builders can
  make rail cover. It applies 100 damage and 500 u/s knockback to each target.
- The host sends `railTrail{start, end, normal, shooterColors, hits}`. Other clients draw the
  core (400 ms fade) and optionally the helix rings. Make rings the default in Octabrix, since
  they look good and are cheap with instanced sprites. Use the Q3 timings in 3.
- Impressive: track `accurateCount` on the host exactly as in 3.
- Show the shooter a host-confirmed hit marker. The beam itself is never "un-drawn", even if
  the host rejects the hit.

### 5.5 Knockback and damage

- One `applyDamage(target, attacker, dir, point, dmg, flags, mod)` on the host, porting 2.2:
  - knockback = min(dmg, 200) × 1000 / 200 u/s, with the knockback timer;
  - half damage to self after knockback;
  - splash with the edge-distance falloff and +24 u lift.
- Knockback must reach the **victim's own client** as an authoritative velocity impulse with
  a tick stamp, so its movement prediction can replay it.

### 5.6 Defer or drop from JK2

- **Defer**:
  - saber locks (latency-sensitive; duel-only in JK2 anyway);
  - dismemberment (do it later as brick-limb pop-off);
  - saber throw guidance at ranks 2–3 (ship rank-1 straight-line throw first);
  - knockaway and broken-parry *animations* (ship the logic with placeholder animations);
  - flip-over and death-from-above specials (need jump-attack animations);
  - per-poly collision.
- **Drop**:
  - Force powers and ranks in general (keep only the derived constants);
  - Jedi Master and Ysalamiri rules;
  - AT-ST multipliers;
  - the Ghoul2-specific code paths;
  - JK2's "try 8 u further up the blade" interpolation hack (replaced by the proper swept quad).
- **Ship first (MVP)**:
  - three styles with the move table and kata rules;
  - auto-block with cones;
  - the clash matrix (bounce, deflect, parry, broken parry);
  - per-style damage, with the strong-style ramp;
  - movement slowdowns;
  - lunge and back attacks;
  - blaster deflection;
  - E-11 primary and alt;
  - rocket primary and homing;
  - railgun;
  - paintball.

---

## 6. Staff saber (JKA)

Researched 2026-12-11 for the double beam saber. Same rules as the rest of this doc: behaviour
and numbers only, no code. The JKA source is GPL v2 too.

**Source.** `github.com/jacoders/openjk` (JKA, GPL v2), shallow-cloned and read only. Nothing
was built or run. Everything is from the **multiplayer** tree `codemp/game/`, cited as
`file:line`. JKA keeps the JK2 saber machinery from section 1, so only the differences for
the staff style (`SS_STAFF`, a single saber with two blades) are listed here. JKA units and
the scale factor are the same as in JK2 (64 u player, gravity 800 u/s²).

### 6.1 What the staff shares with the single saber

- **Same directional table.** The staff goes through the same `PM_SaberAttackForMovement`
  as every style (`bg_saber.c:2182-2558`). The 7 directional attacks, quadrants, start /
  return / transition moves and `chain_attack` links are the same entries of
  `saberMoveData` (`bg_saber.c:148-...`). Keys → attack (same as 1.4):

  | Keys | Staff attack |
  |---|---|
  | right + forward | TL→BR |
  | right + back | BL→TR |
  | right | L→R |
  | left + forward | TR→BL |
  | left + back | BR→TL |
  | left | R→L |
  | forward | T→B (or a special, 6.3) |
  | back | T→B; back stab only if a player is within 128 u straight behind (6.3) |
  | none (from Ready) | T→B (`bg_saber.c:2521-2531`) |

- **Its own animations.** `PM_SetSaberMove` swaps every start / attack / return /
  transition / parry move to the staff's own animation group ("level 7", `A7_*`, `T7_*`,
  `P7_*`...): "staff has an entirely new set of anims, besides special attacks"
  (`bg_saber.c:3807-3818`). Broken attacks, knockaways and parries use the shared
  `P7` set (`:3811-3813`). So the staff swings the same *directions* as a single saber,
  but with different motion (two-ended spins). The stance is `BOTH_SABERSTAFF_STANCE`
  (`bg_pmove.c:316-318`); walk / run use staff versions (`bg_pmove.c:5449-5628`).
- **Many staff transitions are spins.** 16 of the `T7_*` transitions (plus `V7_BL_S7`) are
  in `BG_SpinningSaberAnim` (`bg_panimate.c:572-589`). Spinning animations play on the whole
  body (`bg_saber.c:3940-3943`) and cut movement to ×0.5 (`bg_pmove.c:8435-8445`). No rolls
  while spinning (`bg_pmove.c:3573-3583`).
- **Timing.** Swing durations come from animation lengths in `animation.cfg`, which is not
  in the source (same gap as JK2). The code does not speed-scale staff transitions: only
  fast (×1.5) and strong (×0.75) transitions are scaled (`bg_panimate.c:2714-2727`). A
  per-saber `animSpeedScale` (default 1.0, `bg_saberLoad.c:445`) can scale attack animations
  (`bg_panimate.c:2695-2711`).
- **Power level.** Staff swings (`A7` range) count as **level 2** (medium) for clashes and
  damage (`w_saber.c:3011-3013`). In saber locks the staff also counts as medium
  (`w_saber.c:139-151`).

### 6.2 Chaining

- **No kata limit.** `PM_SaberKataDone` returns "not done" for the staff ("for now, let staff
  attacks infinitely chain", `bg_saber.c:762-766`). Holding attack chains swing after swing
  with no forced return; the strong-style momentum rule (135°-215°) does not apply.
- The rest is JK2 sequencing (1.4): the next move is picked when `weaponTime` reaches 0; if
  the new attack starts where the last one ended it follows directly, otherwise a transition
  (`T7_*`) bridges the quadrants; releasing attack plays the return. The chain counter
  counts attack moves and resets on Ready (`bg_saber.c:3746-3758`).

### 6.3 Staff special moves

All need the staff style with **both blades on**: with one blade the player is in a
"secondary style" and `noSpecials` is set (`bg_saber.c:2169-2185`). Costs are Force points
(`SABER_ALT_ATTACK_POWER` 50, `_LR` 10, `_FB` 25, `bg_saber.c:2053-2055`).

| Move (id) | Trigger | Motion / numbers | Source |
|---|---|---|---|
| **Butterfly** right / left (`LS_BUTTERFLY_RIGHT/LEFT`) | strafe + attack while jump is pressed or held, rising (vertical speed > 20 u/s), less than 70 u above ground; 10 FP | horizontal velocity reset, then 190 u/s sideways; vertical 350 u/s (right) / 250 u/s (left). During the animation all input is ignored; a sideways push continues while more than 450 ms remain. A second hop of 350 (left) / 250 (right) u/s fires if still on the ground 1.2-1.4 s (left) or 1.7-1.8 s (right) before the end. Counts as level 3 (unblockable-strength) for its whole length. | `bg_saber.c:2253-2290`, `:2314-2350`; `bg_pmove.c:9477-9590`; `w_saber.c:3050-3054` |
| **Forward jump attack** (`LS_JUMPATTACK_STAFF_RIGHT`, a forward butterfly) | forward + jump + attack, on the ground or within 40 u, not falling, not already in an attack or transition, weapon ready; 25 FP | jump delayed: input locked, pushed forward (full forward move) through the middle of the animation (from 250 ms in to 100 ms before the end); hops 250 u/s when 1.7-1.8 s remain. The left variant exists in the table but MP always picks the right one (random choice commented out). | `bg_saber.c:2378-2399`, `:1832-1886`; `bg_pmove.c:9522-9590` |
| **Back flip attack** (`LS_A_BACKFLIP_ATK`) | back + jump + attack, same ground / ready conditions, Force Jump rank > 1 | vertical velocity 500 u/s at once; in mid-animation (more than 800 ms left, at least 400 ms in) still on the ground: 100 u/s backwards and 300 u/s up. Moves from Q_B to Q_T (an overhead arc). Level 3 except the first 200 ms and the last 1.2 s. | `bg_saber.c:2469-2485`, `:1696-1731`; `bg_pmove.c:9597-9625`; `w_saber.c:3147-3157` |
| **Spin attack** (`LS_SPINATTACK`, staff version of the lunge slot) | crouched + forward + attack on the ground, weapon ready; 25 FP | movement **and view** locked for the whole move (`forwardmove = rightmove = upmove = 0`); whole body; the legs follow the torso animation. Level 2 except the first and last 500 ms. | `bg_saber.c:2440-2451`, `:1821-1824`; `bg_pmove.c:5206-5209`, `:9630-9636`; `w_saber.c:3165-3175` |
| **Kata "soul cal"** (`LS_STAFF_SOULCAL`, a forward spinning staff attack) | attack **and** alt attack together, standing still (no forward/right/up), on the ground, in Ready or a start move; 50 FP | jump suppressed during it; a roll may cancel it while 250-700 ms of the legs animation remain. Level 3 between 600 ms in and 650 ms before the end. | `bg_saber.c:2650-2689`, `:3282-3360`; `bg_pmove.c:10085-10100`; `bg_panimate.c:1438-1447`; `w_saber.c:3220-3230` |
| **Kicks** (`LS_KICK_F/B/R/L`, air versions `_AIR`) | alt attack + one direction, in Ready, not ducked. The staff kicks **instead of throwing** (it has no saber throw). A kick may also cut short a return move. In the air (> 64 u up) the kick becomes the air version; without a direction there is no kick (the multi-enemy kicks are disabled with `if (0)`). | 10-15 damage, push 50-100 (75-125 for some), reach 1.5 × half-width + 16 + 8 u. Kick moves are level 3 for the saber. Movement is "stiffened" (no input) while kicking. | `bg_saber.c:2561-2630`, `:2691-2715`, `:2968-2995`, `:3437-3504`; `w_saber.c:7480`, `:7651-7660`, `:3183-3187`; `bg_pmove.c:10281-10284` |
| **Stab down** (`LS_STABDOWN_STAFF`) | forward + attack with a knocked-down player within 164 u in front | forced forward walk, frozen in the last 800 ms | `bg_saber.c:587-646`; `bg_pmove.c:10290-10305` |
| Back attack | back + attack with a player behind | the staff always uses the weak **back stab**, never the medium/strong back attack | `bg_saber.c:2486-2502` |

The single-saber specials (lunge, flip-over, death from above, cartwheels) are not
available to the staff: the forward/strafe/crouch slots are taken by the moves above.

### 6.4 Blades on / one blade

- The **style key** (`saberAttackCycle`) does not cycle styles for a staff: it **toggles the
  second blade** (`Cmd_SaberAttackCycle_f`, `g_cmds.c:2757`, `:2826-2880`). It cannot turn
  the blade back on while the saber is thrown.
- With one blade off (`saberHolstered == 1`) the style becomes the saber's
  `singleBladeStyle` if it has one (default none, `bg_saberLoad.c:431`), else stays staff
  (`g_active.c:1976-1993`). If the player is mid-swing the change is **queued** until the
  weapon is ready, "or we might cause unexpected chaining" (`g_cmds.c:2876-2886`).
- In that secondary style: no specials (`bg_saber.c:2169-2185`) and no kata
  (`bg_saber.c:2650-2655`).
- The off blade does no damage and no blocking: blade loops stop after the first blade when
  one is holstered (`w_saber.c:527-540`, `:8838-8845`).
- The saber only counts as "off" when **both** blades are off (`BG_SabersOff`,
  `bg_pmove.c:223-237`), so one blade still auto-blocks.

### 6.5 Blocking

- **The block cone is not staff-specific.** `WP_SaberCanBlock` (`w_saber.c:9282-9420`)
  has no style test: the same Saber Defense thresholds (0.9 / 0.6 / 0.05, minus 0.25 against
  a saber, `InFront` flat dot) and the same conditions (not attacking, not holding attack,
  in Ready or a parry) apply.
- The parry quadrant is chosen the same way (`WP_SaberBlockNonRandom`, `w_saber.c:9133-9200`):
  above the eye ±0.3 right-dot → upper left / top / upper right; down to 20 u below
  ±0.1; lower → lower left / right. The staff plays its own `P7` parry animations.
- **Two-bladed coverage:** the saber's clash box is sized to enclose **all active blades**
  of a multi-bladed saber (`SetSaberBoxSize`, `w_saber.c:487-545`), so with both blades on,
  the area where other blades can hit it spans both ends. Each active blade also does its own
  damage trace.
- Parry length and debounce are shared: `SABER_BLOCK_DUR` 150 ms (`bg_public.h:1213`);
  after a parry, `weaponTime` = parry debounce (500 / 300 / 150 / 50 ms by Defense rank) +
  200 ms (`bg_saber.c:2718-2724`, `:3119`).

### 6.6 Damage

- **Default (`d_saberSPStyleDamage` 1, `g_xcvar.h:60`).** Damage = ceil(fDmg × trace length ×
  (1 − hit fraction) × 0.1 × 0.33), with fDmg = 2.5 × the move's power level
  (`w_saber.c:4065-4150`). Staff swings are level 2 → fDmg 5 (fast 2.5, strong 7.5). The
  spin attacks (`SPINATTACK6/7`) use a fixed 2.5 because they are "too easy to do". Outside
  duel / power duel / siege, fDmg is doubled. Each active blade traces separately, so a
  staff can land two hits in one swing.
- **Alternative branch (`d_saberSPStyleDamage` 0)** (`w_saber.c:4182-4226`): staff (and
  dual) swings ramp from 2 up to 70, peaking at the middle of the animation
  (`G_GetAttackDamage`, `w_saber.c:2231-2270`); specials ramp 2-90; the spin attack does a
  flat 10 ("long, can hit a lot"); the saber does only 2 during kicks; the staff kata ramps
  60-70. For comparison: single fast 35 (`SABER_HITDAMAGE`, `w_saber.c:1090`), medium 60,
  strong ramps 2-120.

### 6.7 Movement while swinging

`bg_pmove.c:8415-8466`. The staff uses the **medium** numbers:

| Situation | Staff | (fast / strong) |
|---|---|---|
| attacking while moving backwards | ×0.60 | ×0.75 / ×0.45 |
| spinning animation (incl. most staff transitions) | ×0.5 | ×0.5 / ×0.3 |
| attacking, other directions | ×0.85 | ×1.0 / ×0.55 |
| transitions | no slowdown (strong only) | |

Specials lock input as listed in 6.3 (butterflies, jump attacks, spin attack, kicks).

### 6.8 How Octabrix maps it (implementation notes, not JKA)

`client/src/play/saberRules.ts`, `play/controller.ts`, `character/animation.ts`:

- **Keys.** Alt attack = F (the right mouse button is the camera); "crouched" = holding C. The
  style key L toggles the second blade.
- **Jump numbers.** JKA launch speeds are converted by apex height (scaled by body height) under
  our gravity: butterfly 300 u/s → 4.5 studs (one value for both sides, not 350 / 250), forward
  jump attack 250 u/s → 3.2 studs, launched 0.25 s in, back flip 500 u/s → 12.6 studs.
  Horizontal speeds are scaled by run speed (190 u/s sideways → 12.2 studs/s).
- **Chaining.** Staff swings 120 / 320 / 180 ms (our numbers). The next swing starts at the end
  of the attack phase, 440 ms in. It skips the wind-up when it starts where the last one
  ended; otherwise the wind-up blends from the last pose, like a transition.
- **Not implemented:** the targeted moves (back stab, stab down; there are no other players
  yet), Force point costs, rolls out of the kata, and damage (there is no damage system yet; the
  block rule is data on the controller).

### 6.9 Not found in the source (staff)

- Swing, spin and kata durations (animation lengths in `animation.cfg`).
- Which `singleBladeStyle` the stock staff sabers use (set in `.sab` data files, not in code).

---

## Things not found in the source

- Per-style swing durations: these live in `animation.cfg`, which is not in this repo.
- Exact client-side rocket lock timings: only the server comment ("locks client-side at 8")
  was read. The cgame lock HUD code was not examined.
- The JK2 server frame rate is not set in game code (it is an engine `sv_fps` setting), so the
  blade sampling interval was not confirmed from this source.

---

## 7. Saber burn marks and wall hits (OpenJK)

Researched 2026-12-12 for the Octabrix burn marks (`client/src/render/burnMarks.ts`) and blade
contact (`client/src/play/melee.ts`). Same licensing rule as the rest of this doc: behaviour and
numbers only, no code.

**Source.** `github.com/JACoders/OpenJK`, commit `e0d2d8e` (2026-12-01), shallow sparse clone of
`codemp/cgame`, `codemp/game`, `code/cgame`, `code/game`, read only and deleted afterwards. OpenJK
is the community-maintained GPL release of the Jedi Academy source. MP paths are `codemp/...`; SP
paths are `code/...`. JKA's mark code matches the JK2 1.04 MP tree used in sections 1 to 5 in
structure; only JKA was read for this section.

### 7.1 When a mark is made (client side, every frame, per blade)

- With `cg_saberContact` on (default 1, `codemp/cgame/cg_xcvar.h:115`), the client traces each
  blade from its base (`org_`) to its tip (`end`) against solid world geometry every frame
  (`codemp/cgame/cg_players.c:6194-6203`). Only one trace direction is used; the comment at
  `cg_players.c:6194` says tracing both ways put marks on both sides of thin walls and looked bad.
- On a hit it plays a spark effect at the hit point along the surface normal, unless the surface is
  flagged no-impact (sky) or the saber has `SFL2_NO_WALL_MARKS` (`cg_players.c:6218-6223`). The
  drawn blade is then cut short at the hit point (`cg_players.c:6226-6229`).
- **Connect the dots.** Each blade keeps the previous frame's contact point and normal
  (`trail.oldPos`, `trail.oldNormal`) and a flag saying whether it has one (`haveOldPos`). If it has
  one, it lays a mark from the old point to the new hit point (`cg_players.c:6236-6243`); if not, it
  just sets the flag so the next frame's contact can connect (`cg_players.c:6253-6257`). The new
  point is always stored (`cg_players.c:6262-6264`). A frame without contact clears the flag, so the
  next contact starts a new streak (`cg_players.c:6266-6279`).
- Marks only go on architecture: the world, terrain, or entities flagged permanent, not on movers or
  players (`cg_players.c:6240-6241`).
- **Sound.** On a marking contact it plays one of `saberhitwall1..3` at most every 100 ms per blade
  (`cg_players.c:6245-6250`); SP does the same with its own debounce field
  (`code/cgame/cg_players.cpp:6494-6497`).

### 7.2 The mark itself (`CG_CreateSaberMarks`, `codemp/cgame/cg_players.c:5501-5669`)

- A quad is built around the segment old point -> new point: the texture axis runs along the travel
  direction, the second axis is the cross product with the surface normal, and the quad is padded by
  a "radius" of **0.65 units** on every side, including past both ends along the travel direction
  (`cg_players.c:5513`, `5524-5537`). At 64 u per player height that is about 1.3 u wide, i.e. a thin
  line: roughly 0.1 stud at Octabrix scale.
- The quad is projected onto the world surfaces along the negative normal (`R_MarkFragments`),
  giving up to 128 clipped fragments (`cg_players.c:5539-5543`, limits at `cg_players.c:5496-5497`).
  Texture coordinates are scaled along / across with a little random jitter per vertex
  (`cg_players.c:5559-5560`), so repeated strips don't line up exactly.
- **Two persistent mark polys per fragment** (the default path, `cg_saberDynamicMarks` is 0,
  `cg_xcvar.h:116`):
  1. the **burn**: shader `gfx/damage/rivetmark` (`cg_main.c:648`), white vertex colour, faded by
     **alpha** at the end of its life (`cg_players.c:5649-5655`);
  2. the **glow**: shader `gfx/effects/saberDamageGlow` (`cg_main.c:2542`), vertex colour red
     215-255, green 96-128, blue 0-15 (an orange), faded by **colour** (towards black, which is
     invisible for an additive glow) (`cg_players.c:5657-5666`). Its start time is set **8.5 s in the
     past** (`cg_players.c:5660`; SP `code/cgame/cg_players.cpp:5920`) so that it is already in its
     fade window: "by moving the start time back, we can hack it to fade out way before the burn does"
     (comment at `cg_players.c:5658`).
- **Lifetimes** come from the generic mark code: every mark poly lives `MARK_TOTAL_TIME` = 10 000 ms
  and fades over the last `MARK_FADE_TIME` = 1 000 ms (`codemp/cgame/cg_marks.c:238-239`, SP
  `code/cgame/cg_marks.cpp:230`). Alpha-fading marks scale vertex alpha, the others scale vertex
  colour (`cg_marks.c:282-307`). So: **the glow shows for 1.5 s** (full for 0.5 s, then fading to
  nothing over 1 s), **the scorch stays 10 s** and fades out over its last second.
- **Pool.** `MAX_MARK_POLYS` = 256 for all marks of every kind (`codemp/cgame/cg_local.h:71`).
  When it is full, the oldest marks are freed to make room (`cg_marks.c:89-101`). Each fragment
  holds at most `MAX_VERTS_ON_POLY` = 10 vertices (`cg_local.h:70`, clamp at `cg_players.c:5545-5548`).
- The optional dynamic-marks path (`cg_saberDynamicMarks` 1) uses FX polys instead: a black burn
  living `cg_saberDynamicMarkTime` = 60 000 ms (`cg_xcvar.h:117`, `cg_players.c:5626`) plus a glow
  living only 100 ms (`cg_players.c:5642`), and it gives up on fragments wider than 3 u because
  AddPoly misbehaves across two planes (`cg_players.c:5600-5607`).
- The shader files themselves (`rivetmark`, `saberDamageGlow`) live in the game's asset archives,
  not in the source tree, so their blend modes and textures were **not found**.

### 7.3 Game side: wall hits

- When the server-side blade trace hits the world or terrain, it raises `SEF_HITWALL` for the AI
  and remembers the wall hit (`codemp/game/w_saber.c:4445-4449`). Damage to non-client entities is
  scaled by `g_saberWallDamageScale` (0.4, `codemp/game/g_xcvar.h:149`, applied at
  `w_saber.c:3571-3574`).
- **Bouncing off walls.** A saber whose `.sab` file sets `bounceOnWalls` (parsed at
  `codemp/game/bg_saberLoad.c:1035`, `1906`) and that hits a wall during a normal attack (or the
  strong-style jump attack) is knocked out of the swing: its move becomes the broken-parry move for
  that attack, `saberBlocked` is set to `BLOCKED_PARRY_BROKEN`, the animation is forced on both body
  halves, a bounce sound plays and a saber-hit event (sparks) is sent at the contact point
  (`w_saber.c:4452-4508`). After a wall hit the blade-sweep loop stops for that frame
  (`w_saber.c:5406-5413`).

### 7.4 How Octabrix maps it

- Contact: the blade segment (hilt end to tip, read from the tool models in grip space) is traced
  through the brick grid with the editor's voxel traversal, base to tip, as JKA does. Because
  Octabrix samples once per rendered frame, the swept area between last frame's and this frame's
  segment is filled with up to 8 interpolated segments (about one per 0.25 stud of blade travel).
- Marks: same connect-the-dots rule (previous contact on the same brick face -> new contact; no
  contact clears it). Instead of projecting onto brushes, the strip is projected onto the hit
  brick's face plane, clipped to that face (Liang-Barsky), padded along and across like JKA's
  radius, and lifted 0.012 stud. One quad, one draw call for all marks, pool of 320 quads reused
  oldest first.
- Look: one premultiplied-alpha pass does both of JKA's layers (rgb adds the orange glow, alpha
  darkens for the scorch). Glow: white-orange for 0.25 s, then decays over about 1.5 s. Scorch: grows
  in as the glow cools, stays 16 s, fades over the last 2.5 s (longer than JKA's 10 s, because a
  brick level is small and the marks are part of the fun). Only flat box bricks take marks; slopes,
  wheels and balls just spark.
- Marks belong to a brick and are cleared when it is removed, moved or edited (the chunk renderer's
  `removed()` is hooked), and all of them on a level load.
- Sound: a sizzle per contact, spaced at least 100 ms (JKA's debounce); a clang when a fast blade
  bites a new face.
- **Swords** (not sabers) take the `bounceOnWalls` idea: the first brick the blade hits during a
  slash, chop or thrust ends the swing; the figure is pushed back (13 studs/s, a small hop), plays a
  0.4 s stagger pose, and can neither steer nor attack for 0.35 s. Sparks and chips in the brick's
  colour fly from the contact point.
