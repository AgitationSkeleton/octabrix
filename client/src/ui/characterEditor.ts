/**
 * Character editor: a side panel for colours, face (with inverted contrast), torso print, hat and
 * tool. The main camera frames the player's figure while it is open; every change applies live and
 * is saved locally.
 */
import {
  BODY_PARTS,
  BodyPart,
  FACE_TEX,
  TORSO_TEX_H,
  TORSO_TEX_W,
} from "../character/catalog";
import { RGB } from "../character/geometry";
import { ACCESSORIES, FACE_GROUPS, PRINTS } from "../character/registry";
import {
  CharacterSpec,
  FIGURE_COLORS,
  WEAPON_COLORS,
  defaultSpec,
  saveSpec,
} from "../character/spec";
import { accessoryIcon } from "../character/iconRenderer";
import { PART_VARIANTS } from "../character/body";
import { play as playSound } from "../audio/sounds";

const PART_LABEL: Record<BodyPart, string> = {
  head: "Head",
  torso: "Torso",
  hips: "Hips",
  leftArm: "Left Arm",
  rightArm: "Right Arm",
  leftLeg: "Left Leg",
  rightLeg: "Right Leg",
};

const css = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface CharacterEditorOptions {
  /** Save every change as the player's figure (default true; the NPC outfit maker turns it off). */
  persist?: boolean;
  /** Panel title (default "Character"). */
  title?: string;
  /** Extra controls drawn at the top of the panel body on every redraw (outfit save / load). */
  extra?: (body: HTMLElement, editor: CharacterEditor) => void;
}

export class CharacterEditor {
  private panel: HTMLDivElement | null = null;
  private part: BodyPart | "limbs" = "torso";
  private spec!: CharacterSpec;

  constructor(
    private getSpec: () => CharacterSpec,
    private apply: (s: CharacterSpec) => void,
    private onOpen: () => void,
    private onClose: () => void,
    private opts: CharacterEditorOptions = {},
  ) {}

  /** The spec being edited (a copy; changes go through apply). */
  get current(): CharacterSpec {
    return this.spec;
  }

  /** Replace the whole spec (outfit load) and redraw. */
  setSpec(s: CharacterSpec) {
    this.change((cur) => Object.assign(cur, structuredClone(s)));
  }

  get isOpen() {
    return !!this.panel;
  }

  open() {
    if (this.panel) return;
    this.spec = structuredClone(this.getSpec());
    this.panel = el("div", "char-editor");
    document.body.append(this.panel);
    this.render();
    this.onOpen();
  }

  close() {
    this.panel?.remove();
    this.panel = null;
    this.onClose();
  }

  private change(fn: (s: CharacterSpec) => void) {
    fn(this.spec);
    this.apply(this.spec);
    if (this.opts.persist !== false) saveSpec(this.spec);
    this.render();
  }

  private render() {
    const p = this.panel!;
    const keepScroll =
      (p.querySelector(".char-body") as HTMLElement | null)?.scrollTop ?? 0;
    p.innerHTML = "";
    const title = el("div", "dialog-title", this.opts.title ?? "Character");
    const x = el("button", "small", "x");
    x.addEventListener("click", () => this.close());
    title.append(x);
    p.append(title);
    const body = el("div", "char-body");
    p.append(body);
    this.opts.extra?.(body, this);

    // ---- colours
    const colors = el("fieldset");
    colors.append(el("legend", "", "Colours"));
    const parts = el("div", "row wrap");
    for (const k of [...BODY_PARTS, "limbs"] as (BodyPart | "limbs")[]) {
      const b = el(
        "button",
        "pick" + (this.part === k ? " active" : ""),
        k === "limbs" ? "All Limbs" : PART_LABEL[k],
      );
      if (k !== "limbs") {
        const sw = el("span", "mini-swatch");
        sw.style.background = css(this.spec.colors[k]);
        b.prepend(sw);
      }
      b.addEventListener("click", () => {
        this.part = k;
        this.render();
      });
      parts.append(b);
    }
    colors.append(parts);
    const sw = el("div", "swatches");
    for (const c of FIGURE_COLORS) {
      const b = el("button", "swatch");
      b.style.background = css(c.rgb);
      b.title = c.name;
      b.addEventListener("click", () =>
        this.change((s) => {
          const targets: BodyPart[] =
            this.part === "limbs"
              ? ["leftArm", "rightArm", "leftLeg", "rightLeg"]
              : [this.part as BodyPart];
          for (const t of targets) s.colors[t] = [...c.rgb] as RGB;
        }),
      );
      sw.append(b);
    }
    colors.append(sw);
    body.append(colors);

    // ---- body part shapes
    const shapes = el("fieldset");
    shapes.append(el("legend", "", "Body Parts"));
    for (const p of BODY_PARTS) {
      const opts = PART_VARIANTS[p];
      if (opts.length < 2) continue;
      const row = el("div", "row wrap");
      row.append(el("span", "lbl part-lbl", PART_LABEL[p]));
      for (const v of opts) {
        const cur = this.spec.variants?.[p] ?? "standard";
        const b = el(
          "button",
          "pick small-pick" + (cur === v.id ? " active" : ""),
          v.name,
        );
        b.addEventListener("click", () =>
          this.change((s) => {
            s.variants = { ...(s.variants ?? {}), [p]: v.id };
          }),
        );
        row.append(b);
      }
      shapes.append(row);
    }
    body.append(shapes);

    // ---- face
    const faces = el("fieldset");
    faces.append(el("legend", "", "Face"));
    const inv = el("label", "check-row");
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = this.spec.faceInverted;
    cb.addEventListener("change", () =>
      this.change((s) => (s.faceInverted = cb.checked)),
    );
    inv.append(
      cb,
      document.createTextNode(" Inverted contrast (light features)"),
    );
    faces.append(inv);
    // one row (wrapping if long) per group of related faces
    for (const group of FACE_GROUPS) {
      const fg = el("div", "thumb-grid face-row");
      fg.title = group.name;
      for (const f of group.faces) {
        const t = this.thumb(f.name, this.spec.face === f.id, 56, 56, (ctx) => {
          ctx.fillStyle = css(this.spec.colors.head);
          ctx.fillRect(0, 0, 56, 56);
          ctx.save();
          ctx.scale(56 / FACE_TEX, 56 / FACE_TEX);
          f.draw(ctx, FACE_TEX, { inverted: this.spec.faceInverted });
          ctx.restore();
        });
        t.addEventListener("click", () => this.change((s) => (s.face = f.id)));
        fg.append(t);
      }
      faces.append(fg);
    }
    body.append(faces);

    // ---- torso print
    const prints = el("fieldset");
    prints.append(el("legend", "", "Shirt"));
    const pg = el("div", "thumb-grid");
    const none = this.thumb(
      "Plain",
      this.spec.torsoPrint === null,
      64,
      56,
      (ctx) => {
        ctx.fillStyle = css(this.spec.colors.torso);
        ctx.fillRect(0, 0, 64, 56);
      },
    );
    none.addEventListener("click", () =>
      this.change((s) => (s.torsoPrint = null)),
    );
    pg.append(none);
    for (const pr of PRINTS) {
      const t = this.thumb(
        pr.name,
        this.spec.torsoPrint === pr.id,
        64,
        56,
        (ctx) => {
          ctx.fillStyle = css(this.spec.colors.torso);
          ctx.fillRect(0, 0, 64, 56);
          ctx.save();
          ctx.scale(64 / TORSO_TEX_W, 56 / TORSO_TEX_H);
          pr.draw(ctx, TORSO_TEX_W, TORSO_TEX_H);
          ctx.restore();
        },
      );
      t.addEventListener("click", () =>
        this.change((s) => {
          s.torsoPrint = pr.id; // the print only: body colours stay as the player set them
        }),
      );
      pg.append(t);
    }
    prints.append(pg);
    body.append(prints);

    // ---- hat / tool: icon buttons (rendered from the models)
    for (const slot of ["hat", "tool"] as const) {
      const fs = el("fieldset");
      fs.append(el("legend", "", slot === "hat" ? "Hat" : "Tool"));
      const grid = el("div", "thumb-grid");
      const items = [
        { id: null as string | null, name: "None" },
        ...ACCESSORIES.filter((a) => a.slot === slot && !a.buildTool),
      ];
      for (const a of items) {
        const b = el(
          "button",
          "thumb icon-thumb" + (this.spec[slot] === a.id ? " active" : ""),
        );
        b.title = a.name;
        const url = a.id ? accessoryIcon(a.id, 64) : null;
        if (url) {
          const img = el("img");
          img.src = url;
          img.width = 56;
          img.height = 56;
          img.alt = a.name;
          b.append(img);
        } else b.append(el("span", "none-label", "None"));
        b.addEventListener("click", () => {
          this.change((s) => (s[slot] = a.id));
          // picking a weapon plays its draw sound (sabers ignite, the rest the equip sound)
          if (slot === "tool" && a.id) playSound(a.id.includes("saber") ? "weapon/saber_ignite" : "weapon/equip");
        });
        grid.append(b);
      }
      fs.append(grid);
      if (slot === "hat") this.hatColours(fs);
      body.append(fs);
    }

    // ---- weapon colour: beam blades now, laser bolts in combat
    const wc = el("fieldset");
    wc.append(el("legend", "", "Weapon Colour (beams and bolts)"));
    const wrow = el("div", "swatches");
    const def = el(
      "button",
      "swatch" + (this.spec.weaponColor ? "" : " active"),
      "Def",
    );
    def.title = "Each weapon's own colour";
    def.style.fontSize = "10px";
    def.addEventListener("click", () =>
      this.change((s) => (s.weaponColor = null)),
    );
    wrow.append(def);
    for (const c of WEAPON_COLORS) {
      const on =
        !!this.spec.weaponColor &&
        this.spec.weaponColor.join() === c.rgb.join();
      const b = el("button", "swatch" + (on ? " active" : ""));
      b.style.background = css(c.rgb);
      b.title = c.name;
      b.addEventListener("click", () =>
        this.change((s) => (s.weaponColor = [...c.rgb] as RGB)),
      );
      wrow.append(b);
    }
    wc.append(wrow);
    body.append(wc);

    const hand = el("fieldset");
    hand.append(el("legend", "", "Handedness"));
    const hrow = el("div", "row");
    for (const h of ["right", "left"] as const) {
      const b = el(
        "button",
        "pick" + ((this.spec.handedness ?? "right") === h ? " active" : ""),
        h === "right" ? "Right-handed" : "Left-handed",
      );
      b.addEventListener("click", () => this.change((s) => (s.handedness = h)));
      hrow.append(b);
    }
    hand.append(hrow);
    body.append(hand);

    const foot = el("div", "row");
    const reset = el("button", "", "Reset to default");
    reset.addEventListener("click", () =>
      this.change((s) => Object.assign(s, defaultSpec())),
    );
    const done = el("button", "ok", "Done");
    done.addEventListener("click", () => this.close());
    foot.append(reset, done);
    body.append(foot);
    body.scrollTop = keepScroll; // redraws after each click must not jump back to the top
  }

  /** Colour rows for the chosen hat: main colour, and the secondary part if it has one. */
  private hatColours(fs: HTMLElement) {
    const hat = ACCESSORIES.find((a) => a.id === this.spec.hat);
    if (!hat?.colors) return;
    const row = (
      label: string,
      current: RGB | null,
      fallback: RGB,
      set: (c: RGB | null) => void,
    ) => {
      fs.append(el("div", "sub-label", label));
      const sw = el("div", "swatches");
      const def = el("button", "swatch" + (current ? "" : " active"));
      def.style.background = css(fallback);
      def.title = "Default";
      def.textContent = "D";
      def.style.fontSize = "10px";
      def.addEventListener("click", () => this.change(() => set(null)));
      sw.append(def);
      for (const c of FIGURE_COLORS) {
        const b = el(
          "button",
          "swatch" +
            (current && current.join() === c.rgb.join() ? " active" : ""),
        );
        b.style.background = css(c.rgb);
        b.title = c.name;
        b.addEventListener("click", () =>
          this.change(() => set([...c.rgb] as RGB)),
        );
        sw.append(b);
      }
      fs.append(sw);
    };
    row(
      "Hat colour",
      this.spec.hatColor,
      hat.colors.primary,
      (c) => (this.spec.hatColor = c),
    );
    const sec = hat.colors.secondary;
    if (sec) {
      row(
        `${sec.name} colour`,
        this.spec.hatSecondary,
        sec.color,
        (c) => (this.spec.hatSecondary = c),
      );
    }
    if (sec?.transparent) {
      const lab = el("label", "check-row");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = !this.spec.hatSecondaryOpaque;
      cb.addEventListener("change", () =>
        this.change((s) => (s.hatSecondaryOpaque = !cb.checked)),
      );
      lab.append(
        cb,
        document.createTextNode(` See-through ${sec.name.toLowerCase()}`),
      );
      fs.append(lab);
    }
  }

  private thumb(
    title: string,
    active: boolean,
    w: number,
    h: number,
    draw: (ctx: CanvasRenderingContext2D) => void,
  ) {
    const b = el("button", "thumb" + (active ? " active" : ""));
    b.title = title;
    const c = el("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d")!);
    b.append(c);
    return b;
  }
}
