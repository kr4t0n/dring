# AGENTS.md

<!-- nodex:start -->
## Design language: Mono Editorial

This project uses the `mono-editorial` design language from nodex.

- **Read `docs/DESIGN.md` before writing any UI.** It holds the rules
  that token values cannot express, including the anti-patterns.
- Tokens live in `src/styles/nodex-tokens.css`. Reference them as `var(--nx-*)`.
  Never hardcode a colour, radius, or stroke width that a token already names.
- Check supported modes with `nodex list --json`. If dark is declared, select it
  with `data-nx-language="mono-editorial" data-nx-mode="dark"` on the same
  ancestor. Omit the mode for the default; switch the attribute without remounting
  components. Nested language boundaries reset to their own default.
- Components fetched from nodex land in `src/components/nodex`. They are
  yours to edit; nodex does not update them.
- **Use Nodex primitives for matching controls and surfaces.** Before implementing
  UI, inspect the installed primitives and existing application wrappers around
  them. Reuse, extend or compose them for buttons, inputs, selects, cards, dialogs
  and other supported interface elements.
- If a needed primitive is missing locally, search with
  `nodex search --tier primitive --design mono-editorial`, inspect its API
  with `nodex show <primitive> --design mono-editorial`, and install it with
  `nodex add <primitive>`. Read the delivered component's props before using it.
- Create a custom replacement only when no suitable primitive exists or a
  concrete functional or accessibility gap prevents reuse or composition.
  Use semantic HTML and language tokens for layouts and UI the primitives do
  not cover.
- Add more with `nodex add mono-editorial/<component>`, and search what is
  available with `nodex search --design mono-editorial`.
- Components accept real data through typed React props. Example datasets stay
  in the registry. Import the token stylesheet once at the application entry.
- `nodex lint` checks explicit source token references. Rendering, interactions,
  responsiveness and accessibility still need application verification.
<!-- nodex:end -->
