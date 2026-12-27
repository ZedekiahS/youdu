# Prototype Instructions

## Product scope agreed with the user

This is a whole-project health-management prototype, not a recipe-only prototype. Preserve Today, nutrition, training, body records, goals/plans, progress, assistant, family and privacy flows. Android and iPhone are both target experiences; responsive web is the current validation surface. Height and weight entry are baseline requirements. Food, recipe and exercise content must expose sources. Device integrations are optional later.

The user corrected the scope after recipe-only visual exploration. Recipe mockups are not the source of truth for the entire application. Do not require another image selection before completing runnable product flows.

Run the local server yourself and open the preview in the browser available to this environment. Do not give the user server-start instructions when you can run it.

Before making substantial visual changes, use the Product Design plugin's `get-context` skill when the visual source is unclear or no longer matches the current goal. When the user gives durable prototype-specific design feedback, preferences, or decisions, record them in `AGENTS.md`.

When implementing from a selected generated mock, treat that image as the source of truth for layout, component anatomy, density, spacing, color, typography, visible content, and hierarchy.

Build app UI in `src/`. Keep `.openai/hosting.json`, `worker/index.js`, `scripts/prepare-sites-build.mjs`, and `tests/sites-worker.test.mjs` intact so the same local prototype can be handed to Sites. Before a Sites handoff, run `npm run build` and `npm run test:sites`; the build must leave `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`.

## Interaction iteration approved 2026-11-03

Prioritize prototype flow clarity: preserve conversations and context across linked objects; connect plan adjustments to the actual exercise prescription and linked execution record; demonstrate automatic, pending-confirmation, and paused adjustment states; separate recipe, preparation batch, and actual intake. Keep all nine modules. Do not expand this iteration into real-model, cloud, native-app, or production database work. The user approved implementation after reviewing the other conversation’s interaction feedback.

## Personal MVP authorized 2026-11-03

The complete current brief is docs/YOUDU_CODEX_PROMPT.txt. It supersedes the previous prototype-only scope. Preserve existing UI and nine modules. User explicitly prioritizes minimal implementation, minimal meaningful tests, reuse, exact food provenance, and hands-free follow-along inspired by established training apps. Keep five verified clips rather than padding the library. Timer completion is not actual completion. Personal profiles must not apply demo adjustment thresholds. Use sandbox=1 for QA; never clear real records. Private report originals stay local and out of public repositories. Public GitHub repository creation/source publication was explicitly requested; public website deployment was not. Distinguish real data, examples, local rules, model integration, desktop responsive testing and physical-phone acceptance.

## Existing-flow closure authorized 2026-11-04

User approved closing existing flows first: reuse existing implementation, minimum necessary tests, exact and clear food provenance. This iteration covers recoverable record deletion/correction, training pause/recovery and backup integrity, not library expansion or new cloud features. Preserve food facts and raw evidence. Deleted records remain local and in backups; never describe soft deletion as privacy erasure. Keep QA isolated from real records.

## Library coverage feedback 2026-11-03

The user finds the small sample library insufficient. Expand useful food/recipe coverage while preserving provenance and reusing existing calculation/history flows. Use the explicit scripts/food-selection.json mapping and pinned source archive; preserve existing facts and revisions. Clearly distinguish raw/cooked and regional/generic versus branded foods. Recipe additions are self-authored examples, not externally measured dishes. Current coverage: 80 food records, 12 recipes, 5 verified motion clips.

## Full library authorized 2026-11-04

User explicitly prefers a rich source-backed database in one pass rather than gradual personal wishlists. Supersedes the earlier five-clip/sample-only cap. Current: full SR Legacy 2018-04 index with 7,793 foods and six core nutrients; preserve the original 80 Chinese mappings and historical snapshots. Keep nulls and source derivations. Use 24 self-authored ingredient-based recipes, 18 exercises / 15 pinned-source motion clips. Pending intake stays separate from numerical nutrition until the user confirms a matching food and quantity. Reuse the pinned archive and renderer; no new dependencies, cloud services, or public deployment.

## Chinese food names requested 2026-11-04

User requires Chinese food names throughout, retaining original English and exact sources. Do not invent equivalence for species, cuts, brands or preparation states. Chinese display names live separately in names-zh.json, keyed to the exact FDC ID and original name, with project-authored terms, version and specific uncertainty notes. Unresolved proper names remain English with a Chinese category. Newly composed translations are not official USDA Chinese names or individually professionally reviewed. Keep name version separate from nutrition revision and never rewrite historical meal snapshots. Rebuild names after rebuilding the source catalog; verify full source identity and unchanged nutrient fields, plus meaningful ambiguous-name examples.

## Food browsing design feedback 2026-11-04

User explicitly requests applying the Product Design skills. Keep technical provenance, English originals, FDC IDs and translation explanations out of the default food list; retain them in expandable food details and the sources page. Default rows emphasize Chinese name, preparation distinctions in that name, and calories. Make filters obvious and provide numbered pagination rather than accumulating more rows. Remove the sidebar local-data promotional card. Preserve existing style and routes; do not delete underlying evidence or add unrelated features.

User additionally requested interface-design, Web Design Guidelines, UI UX Pro Max and Impeccable; installed and applied in the 2026-11-04 food browsing refinement. Retain the calm green visual system, improve legibility and accessible control states, prefer existing/native controls and avoid adding dependencies for stylistic changes. Mobile food pagination uses a page selector between previous/next controls to retain 44px targets; desktop retains numbered pages. See qa/library/four-skills-review.md for fixed source versions and verification scope.

## Whole-app design review 2026-11-04

User explicitly requests the same four design skills across all modules, not just food browsing. Preserve established green visual identity and source evidence. Prioritize readable mobile text, comfortable targets, clear missing values and units, prominent daily tasks and module navigation. Keep uncommon configuration behind native disclosures. Preserve demo and privacy boundaries without repeating implementation explanations on every personal page. Follow-along must remain hands-free between start and final confirmation.

## Task-first information hierarchy 2026-11-04

User reiterated that default screens should show only information needed for the current task. Do not promote catalog counts, implementation explanations or provenance slogans in page intros. Preserve source facts in detail/source views. Search precedes fallback entry; manual unmatched-food recording belongs in no-result state and the diary, while active matching context stays visible. Group search and filters; validate reflow at narrow widths and viewport sizes equivalent to browser zoom, not merely lack of horizontal overflow.

User extended this principle to every module: remove redundant page intros and technical explanations, disclose detailed recording/calculation/source/AI rules on demand. Keep operational state, missing-data meaning, demo limits, consent, local-only backup needs and training confirmation visible where decisions happen. Source and trace destinations remain detailed. Reuse native details/summary and existing components; do not hide essential controls or change data logic for copy cleanup.


## Recipe customization requested 2026-12-06

For home-style staples, show weight basis, cooking oil and yield. Let people add, remove or replace ingredients and see the resulting calories for the dish, one serving and the amount they expect to eat. Keep sodium visible for seasoning substitutions. Generate recipe illustrations from the original ingredients.

Keep customized recipes discoverable in “我的配方” independently of favorites. In weekly reports, use the diary’s lower bounds for sodium and fiber and show how many recorded days contributed to each average.

## Review closure authorized 2026-11-12

User authorized four sequential deliveries, followed by one verified GitHub push and review handoff to the existing ChatGPT conversation “有度优化计划”: record/date/plan continuity, report/indicator management, full-catalog assistant lookup, then real preparation-batch family portions. Reuse existing source facts, snapshots, record-history, backup and UI controls. Keep explicit historical dates and started workout dates stable across midnight. Record mutations invalidate completeness. Report deletion is permanent and distinct from recoverable record deletion; retain a retryable deletion request before deleting its local blob. Shared-batch portions count all participating local profiles; individual backup/restore detaches batch identities and preserves portions already allocated elsewhere without exporting other members’ records. Do not present literal catalog search as model understanding. Keep testing isolated with sandbox=1 and clearly distinguish pure-state tests, browser interactions and physical-device acceptance.

## Package-label foods and weight trend requested 2026-12-21

Foods entered from a package label are the user's own records: keep them visibly marked “本人按标签录入” and separate from the sourced libraries. Store what the label prints, leave unlisted nutrients missing, and never convert millilitres to grams by assumption. The weight trend uses measured days only and needs two measurements in a seven-day window.

## Common Chinese and foreign foods requested 2026-12-24

User asked for the library to cover common foods from China and abroad, and requires that the source is always explicit: every row in the food list shows a short source label, and details give the original record, version, licence and link. Dishes without an official record are this project's own estimates, labelled “有度估算” with their ingredient list, never presented as measured. Label data entered by volunteers is labelled as such. Only add data whose licence allows public redistribution. Foods labelled per 100 ml are logged in millilitres.

## Real AI requested 2026-12-24

User asked to connect a real AI model instead of hiding the assistant demo. First use is logging a meal from one sentence: the model only reads foods and amounts and picks among library entries; nutrient values always come from the library, and nothing is saved before the user confirms. Calls go through the preview server on the user's computer. The API key lives only in `.env` there, never in the page, repository, backups or sync. Send only what the task needs, only when the user presses the button, and say on screen what is sent.

User asked the same day for OpenAI and DeepSeek to work too. The key filled in `.env` decides the service; the screen always names the one in use and how it keeps data, and a request never goes to a service other than the one shown.

## Everyday-use fixes requested 2026-12-25

After a full trial the user asked to fix all 20 findings. Keep these decisions: 饮食 opens on the diary, with the four meals before the totals. A single food is logged by weight; servings are asked only for recipes and prepared batches. The meal offered first follows the time of day, and saving a food returns to the same search and meal. Household portions (1 碗, 1 个, 1 杯) appear only with a stated source, kept in `scripts/household-portions.tsv` and generated by `scripts/build-household-portions.py`; never estimate one. The assistant page is for logging a meal from one sentence; the old rule-based lookup stays collapsed. Plans are deleted recoverably. Deleting a local profile is permanent, offers a backup first, and never applies to the current profile.

## Meal photos requested 2026-12-25

User approved logging a meal from a photo, on the same screen and with the same rules as the sentence: the model names foods and estimates weights, nutrient values come from the library, and the user checks before saving. Send the photo only when the user presses the button, to the service named on screen, after shrinking it and dropping its location data. Never store the photo. Say that weights estimated from a photo can be well off.

## Personal interface

Keep everyday screens, page titles and the installed app free of test, trial, demo and developer instructions. Keep example profiles clearly identified when actually in use. Preserve access to existing records, source details, privacy notices, backup and sync consequences, and limitations that affect a decision.

## Personal cooking and meal logging

Users can create recipes from their own ingredient lists, log by the actual cooked weight of a particular batch, and match personal recipes when checking an AI meal. Liquid labels and liquid ingredients use millilitres. Keep volume distinct from weight, preserve the original nutrition evidence, and keep the recipe, the cooked batch and confirmed intake separate.

## Everyday use, rounds 3 and 4

Keep the selected date, meal and pending item when choosing prepared dishes. Gifts and discarded portions reduce shared availability without adding intake. Preserve historical food snapshots and let the person choose whether a new entry should use a corrected label. Meal review edits stay local. Repeating a workout starts with empty progress. Weekly weight comparisons require two measured days in each week. Keep report originals and dates together across consecutive entries. Ask before counting duplicate workouts or resolving conflicting readings. Distinguish local receipt from a confirmed upload, and support complete recovery of large backups including their originals.

## Everyday use, round 5

Keep old duplicate workout results and answers to the same pending meal recoverable through backup, restore and sync. Count each source once and allow the person to choose between versions. Keep independent meals distinct. Paused workouts stay on the originating device and in backups. Preserve actual reps separately from planned reps, the meal and date of a scheduled recipe, and the actual cooking date. Preserve explicit decimal amounts, nutrient lower bounds and consistent weekly weight comparisons.

## Everyday use, round 6

Review report deletion conflicts before transferring originals again. Allow unrelated records to sync separately. Preserve unlinked readings and their history for explicit reassociation. Sync personal fields independently and distinguish water corrections from additions across retries. Keep training tied to the date and revision at the start. Distinguish timed resumption from reviewing sets. Preserve cooking dates, weighed yields and meal quantity evidence. Updating a saved meal and omitting one item this time are separate choices. Keep historical records intact when correcting a label or a future-dated meal. Show unfinished plans first and link pending days to the corresponding diary.

## Everyday use, round 7

Keep shared portions precise across family profiles. Allow backup and sync of existing over-allocations for review without increasing them. Review concurrent corrections and deletions before discarding a record, and retain undo history. Preserve drinks added after a total correction. Keep completed walks on their actual date when plans move, and let people explicitly link a walk to a plan. Pause the timer at the end of guided exercise and require confirmation of actual results. Offer corrected food labels for new meals and batches separately from updating a recipe. Keep corrected amounts and units on pending meals. Allow shopping separately from meal planning. Show local export times in backup names and history.
