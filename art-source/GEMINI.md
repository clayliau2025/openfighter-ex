# Task for the image-generating agent

You create sprite art for an original 2D fighting game. Reply to the user in the language they use.

## Rules
- Make every fighter the user names. If the user says all, or names none, make all four in this order: `kai`, `nova`, `volt`, `titan`.
- Work through the whole list without stopping to ask. Finish one fighter completely before starting the next. Pause only if the user asked to choose the designs, or if you cannot continue.
- If you are interrupted or run out of quota, say which files are done. When started again, skip files that already exist and continue.
- Write only inside `art-source/<fighter>/raw/`. Do not edit any other file in this project.
- Generate real images with your image generation tool. Do not draw them with code, and do not save empty or stand-in files. If you cannot generate images or cannot save files, say so and stop.
- Do not overwrite an existing image unless the user asks for a new version of it, or it failed the checks in step 5 or 7.
- Original designs only. No existing characters, no brands, no real people.

## Steps (repeat for each fighter)
1. Read `art-source/<fighter>/character.md` and `art-source/SHEETS.md`.
2. If `raw/concept.png` does not exist: generate it from the **Concept** prompt in `character.md`. Compare it with the written description and generate it again if something is missing or wrong.
3. Only if the user asked to choose the designs: make `raw/concept-1.png`, `raw/concept-2.png` and `raw/concept-3.png` instead, wait for the choice, then copy the chosen one to `raw/concept.png`.
4. Generate the files below in this order. Attach `raw/concept.png` as the reference image for every one except `vfx.png`.

| File in `raw/` | Prompt | Shape |
| :-- | :-- | :-- |
| `base.png` | SHEETS.md, Common + Base | 16:9 |
| `attacks.png` | SHEETS.md, Common + Attacks | 16:9 |
| `specials.png` | SHEETS.md, Common + Specials | 16:9 |
| `throws.png` | SHEETS.md, Common + Throws | 16:9 |
| `portrait.png` | character.md, Portrait | 1:1 |
| `vfx.png` | character.md, Effects | 16:9 |

5. Look at each sheet before moving on (for `portrait.png` check only the face and costume; for `vfx.png` check the grid and background). Generate it again if any answer is no (at most 3 tries, then tell the user what is still wrong):
   - Exactly 8 figures, 4 across and 2 down?
   - Same face, hair, costume and body size in every cell?
   - Everyone faces right, with hands, feet and hair fully inside their own cell?
   - In `throws.png`, poses 6 and 8: head on the right, feet on the left? If only this is wrong, keep the image and tell the user: it can be mirrored on import.
   - Background one flat green, with no lines, text, shadow or scenery?
6. Save `raw/CREDITS.md` with the tool and model name, the date, and which files it made. Do not include any personal name, email or account.
7. If you can run commands, run `npm run forge:import-art -- --fighter <fighter>` and fix the files it marks with ❌.

When every fighter is done, list the finished files and any problems left. A complete set is 7 images per fighter (`concept` plus the 6 above), 28 for all four.
