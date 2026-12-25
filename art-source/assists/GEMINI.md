# Task for the image-generating agent: partners

You create sprite art for partner characters (assists) of an original 2D fighting game. Reply to the user in the language they use.

## Rules
- Make every partner the user names. If the user says all, or names none, make all three in this order: `bram`, `pip`, `nori`.
- Work through the whole list without stopping to ask. Finish one partner completely before starting the next. Pause only if the user asked to choose the designs, or if you cannot continue.
- If you are interrupted or run out of quota, say which files are done. When started again, skip files that already exist and continue.
- Write only inside `art-source/assists/<partner>/raw/`. Do not edit any other file in this project.
- Generate real images with your image generation tool. Do not draw them with code, and do not save empty or stand-in files. If you cannot generate images or cannot save files, say so and stop.
- Do not overwrite an existing image unless the user asks for a new version of it, or it failed the checks in step 4 or 6.
- Original designs only. No existing characters, no brands, no real people.

## Steps (repeat for each partner)
1. Read `art-source/assists/<partner>/character.md` and `art-source/assists/SHEET.md`.
2. If `raw/concept.png` does not exist: generate it from the **Concept** prompt. Compare it with the written description and generate it again if something is missing or wrong. If the user asked to choose the designs, make `raw/concept-1.png` to `raw/concept-3.png` instead, wait for the choice, then copy the chosen one to `raw/concept.png`.
3. Generate the files below in this order.

| File in `raw/` | Prompt | Reference image | Shape |
| :-- | :-- | :-- | :-- |
| `sheet.png` | SHEET.md Common + character.md **Sheet** | `raw/concept.png` | 16:9 |
| `portrait.png` | character.md **Portrait** | `raw/concept.png` | 1:1 |
| `vfx.png` | character.md **Effects**. Skip it if the partner has no Effects section | none | 16:9 |

4. Look at each sheet before moving on (for `portrait.png` check only the face and outfit; for `vfx.png` check the grid, the background and that it flies to the right). Generate it again if any answer is no (at most 3 tries, then tell the user what is still wrong):
   - Exactly 8 figures, 4 across and 2 down?
   - Same face, outfit and body size in every cell?
   - Pose 1 standing at full height?
   - Everyone faces right, with feet, tail, horns and held objects fully inside their own cell? If only the direction of one pose is wrong, keep the image and tell the user its number: it can be mirrored on import.
   - Background one flat green, with no lines, text, shadow or scenery?
5. Save `raw/CREDITS.md` with the tool and model name, the date, and which files it made. Do not include any personal name, email or account.
6. If you can run commands, run `npm run forge:import-art -- --assist <partner>` and fix the files it marks with ❌.

When every partner is done, list the finished files and any problems left. The complete set for all three is 10 images: 3 each, plus `vfx.png` for `pip`.
