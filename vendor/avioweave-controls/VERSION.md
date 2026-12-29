# AvioWeave Controls (vendored)

Unchanged copy of `src/` and `vendor/` from https://github.com/avioweave/controls at tag v0.1.1
(commit a01ffdc0b0ffee39325fd72254b259d05ff14696), MIT (LICENSE). `vendor/` holds the AvioWeave device libraries
Controls reads USB hardware with (pinned copies, see each `vendor/*/VERSION.md`); keep it beside `src/`.

The sim reads the player's bindings (set up at https://avioweave.github.io/controls/, same saved profile on
avioweave.github.io) through web/js/controls-bridge.js, and the cockpit camera uses the vehicle cockpit config from the
cockpit designer when one was imported there. `?controls=0` turns it off (the built-in keys in web/js/input.js).

To update: copy the new tag's `src/` and `vendor/` over these, update this file, run `node --test tests/js/`.
