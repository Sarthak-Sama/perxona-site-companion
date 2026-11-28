# Perxona theme: the tactile toy box

Concept: your site gets a companion. A yellow blob character with navy ink outlines lives in a world of chunky, pressable controls. Everything feels physical: thick borders, hard offset shadows that collapse when pressed, springy motion. The scan happens on a navy "x-ray" stage.

Link `/assets/theme.css` first. It loads Unbounded (display) and defines every token on `:root`, for light, dark (`prefers-color-scheme`) and the `[data-theme]` overrides.

## Tokens
- Colour: `--paper` (page bg, with a 22px dot grid of `--line`), `--paper-2`, `--card`, `--ink` / `--ink-2` / `--ink-3` (text), `--edge` (borders), `--shadow` (hard shadow colour), `--sun` (accent yellow, always with #101a3a text), `--coral` (danger), `--mint` (success), `--blue` (focus and links), `--stage` / `--stage-fg` / `--stage-muted` (navy x-ray stage), `--char` (character outline, fixed navy).
- ScanViz: `--scanviz-accent` (sun), `--scanviz-bg` (stage), `--scanviz-fg`, `--scanviz-muted`, `--scanviz-danger` (coral), `--scanviz-success` (mint), and `--scanviz-on-accent` (fixed navy).
- Type: `--display` Unbounded 600-700, tight tracking (`--track-display`), sentence case, never all caps. `--font` system sans for body, `--mono` only for code. Scale: `--fs-xs` to `--fs-hero`.
- Radii: `--r-xl` 28 (big cards and stage), `--r-lg` 20, `--r-md` 14 (inputs and tiles), `--r-sm` 10. Buttons and chips are full pills (999px).
- Shadows: hard and offset, never blurred: `--sh-1` 3px, `--sh-2` 4px, `--sh-3` 8px straight down in `--shadow`. Border: `--border` (2px `--edge`).
- Spacing: `--sp-1` to `--sp-8` on an 8pt grid. Motion: `--spring` (overshoot) for anything that pops, `--ease` for travel.

## Signature components
- Button (`.btn`, `.btn.ghost`, `.btn.sm`, or `.btn.big`): pill, 2px edge border, `--sun` fill, navy text, `0 4px 0 var(--shadow)`. On hover it lifts 2px and the shadow grows. On active it moves down 4px and the shadow goes to 0. Ghost = `--card` fill.
- Pills and chips: pill shape, `--paper` fill, 1.5px `--line` border, a bold display numeral then a label. Warning chips use `--coral-soft`.
- Cards: `--card`, 2px edge, `--r-xl`, hard 8px shadow. Number badges are 48px circles: sun when active (rotated -8deg), mint with a tick when done.
- Stage: `--stage` navy with a faint 28px grid, a 2px edge and `--r-lg`. The accent is sun yellow, success is mint and danger is coral.
- Illustration: flat fills and 2px (or 7/120 in viewBox) navy strokes, round caps and joins, and no gradients. The companion is a yellow blob with navy oval eyes and white glints. Its eyes follow the pointer, it blinks every few seconds and it squishes when you type. The icons are 24px line icons with a 2px stroke and round caps.
- Kind colours (site map): page #3a6bff, tab #0fa36b, accordion #8a5cf6, dialog #f2780c, drawer #e0457b, menu #c79400, section #5b6789.

## Motion personality
Playful but reactive. Motion answers the user: press, pop, wave or bounce. Use `--spring` for 0.3-0.5s pops and squish or hop keyframes for the character. Ambient loops are allowed only on the character (float, blink). Under `prefers-reduced-motion`, all of it collapses to instant.
