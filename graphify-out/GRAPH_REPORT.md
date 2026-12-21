# Graph Report - timetable_app  (2026-12-21)

## Corpus Check
- 46 files · ~46,617 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 18 file(s) not represented in the graph (top: .csv 14, (none) 2, .jsonc 1)

## Summary
- 602 nodes · 1394 edges · 25 communities (22 shown, 3 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 35 edges (avg confidence: 0.91)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `e82e2863`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- DataPage.tsx
- dataio.py
- test_import_pipeline.py
- main.tsx
- TimetablePage.tsx
- main.tsx
- api.ts
- excel.py
- RulesPage.tsx
- Autosave.tsx
- Diagnostics.tsx
- workbench-ui.cjs
- compilerOptions
- Timetable considerations
- workspaces.py
- solver.py
- Rules
- load_sample
- Library Skills
- SET Timetable Generator
- Sample data files
- AddCourseDrawer
- main.py
- set-timetable
- api_not_found

## God Nodes (most connected - your core abstractions)
1. `Rules` - 31 edges
2. `Dataset` - 25 edges
3. `CourseEntry()` - 25 edges
4. `import_files()` - 19 edges
5. `build_and_solve()` - 19 edges
6. `generate()` - 18 edges
7. `SessionsTab()` - 17 edges
8. `health()` - 17 edges
9. `react` - 17 edges
10. `current()` - 16 edges

## Surprising Connections (you probably didn't know these)
- `practical()` --uses--> `Dataset`  [INFERRED]
  tests/test_split_practicals.py → app/dataset.py
- `test_manual_lab_assignment_survives_export_and_scheduling()` --uses--> `Dataset`  [INFERRED]
  tests/test_split_practicals.py → app/dataset.py
- `test_split_reserves_full_lab_and_staff_time_per_cohort()` --uses--> `Dataset`  [INFERRED]
  tests/test_split_practicals.py → app/dataset.py
- `schedule()` --uses--> `Dataset`  [INFERRED]
  tests/test_spread.py → app/dataset.py
- `empty_client()` --indirect_call--> `main()`  [INFERRED]
  tests/conftest.py → tools/make_samples.py

## Import Cycles
- None detected.

## Communities (25 total, 3 thin omitted)

### Community 0 - "DataPage.tsx"
Cohesion: 0.06
Nodes (70): DraftSession, Dataset, ORIGINAL_PALETTE, ROOM_TYPES, RoomType, Rules, SessionSpec, useEntryDraft() (+62 more)

### Community 1 - "dataio.py"
Cohesion: 0.06
Nodes (35): _build_cohorts(), _build_lecturers(), _build_rooms(), _build_sessions(), staff(), build_workbook(), _cell(), _ci_lookup() (+27 more)

### Community 2 - "test_import_pipeline.py"
Cohesion: 0.07
Nodes (43): csv_files(), export_csv_zip(), course_hours(), assert_clean(), client(), empty_client(), files_of(), local_storage() (+35 more)

### Community 3 - "main.tsx"
Cohesion: 0.09
Nodes (26): dependencies, react@^18.3.1, react-dom@^18.3.1, @tanstack/react-router@^1.58.0, devDependencies, @types/react@^18.3.3, @types/react-dom@^18.3.0, typescript@^5.5.4 (+18 more)

### Community 4 - "TimetablePage.tsx"
Cohesion: 0.15
Nodes (20): hh(), Lecturer, RoomUtil, SessionRow, HourSelect(), barClass(), Block, blocksFor() (+12 more)

### Community 5 - "main.tsx"
Cohesion: 0.14
Nodes (17): @tanstack/react-query@^5.59.0, watchLocalBuild(), assets(), busy(), check(), hasUnsavedChanges(), SaveFeedback(), dataRoute (+9 more)

### Community 6 - "api.ts"
Cohesion: 0.13
Nodes (14): CellState, Counts, CourseHours, FormatGuide, Health, ImportIssue, ImportReport, Meta (+6 more)

### Community 7 - "excel.py"
Cohesion: 0.10
Nodes (11): build_sheet(), build_staff_key_sheet(), build_utilization_sheet(), build_workbook_bytes(), cohort_blocks(), cohorts_from_results(), course_color(), prepare_for_print() (+3 more)

### Community 8 - "RulesPage.tsx"
Cohesion: 0.25
Nodes (10): Day, DAYS, Unavailability, Weight, Card(), Importance(), RulesPage(), edit() (+2 more)

### Community 9 - "Autosave.tsx"
Cohesion: 0.17
Nodes (15): clearEntryDrafts(), drain(), flush(), Key, listeners, Pending, pending, publish() (+7 more)

### Community 10 - "Diagnostics.tsx"
Cohesion: 0.23
Nodes (11): api, Diagnostic, RetakerClash, Schedule, GenerateButton(), subscribe(), usePending(), destinations (+3 more)

### Community 11 - "workbench-ui.cjs"
Cohesion: 0.12
Nodes (7): assert, { chromium }, { createInterface }, { once }, path, { spawn }, { test }

### Community 12 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noUnusedLocals (+5 more)

### Community 14 - "workspaces.py"
Cohesion: 0.12
Nodes (6): identify(), pool(), read(), save(), save_schedule(), snapshot()

### Community 15 - "solver.py"
Cohesion: 0.13
Nodes (10): generate(), course_base(), dataset_to_inputs(), format_retaker_clash(), _pairs(), retaker_clash_details(), retaker_clashes(), sessions_as_dicts() (+2 more)

### Community 16 - "Rules"
Cohesion: 0.08
Nodes (33): _free_hours(), health(), _longest_block(), _pct(), _room_hours(), room_utilization(), Lunch, MathWindow (+25 more)

### Community 17 - "load_sample"
Cohesion: 0.14
Nodes (11): _dataset(), dataset_health(), get_rules(), load_rules(), load_sample(), put_dataset(), put_rules(), reset_dataset() (+3 more)

### Community 18 - "Library Skills"
Cohesion: 0.33
Nodes (5): Choose skills for a task, Commands, First-Time Setup, Library Skills, Safety

### Community 19 - "SET Timetable Generator"
Cohesion: 0.20
Nodes (9): Colours, Importing data (Excel / CSV), Known limits, Layout, Retakers, Run, SET Timetable Generator, Venue load (+1 more)

### Community 21 - "Sample data files"
Cohesion: 0.22
Nodes (8): Cohorts, Course Units, Folders, How an upload works, Lecturers, Regenerating these files, Rooms, Sample data files

### Community 22 - "AddCourseDrawer"
Cohesion: 0.39
Nodes (7): AddCourseDrawer(), makeRow(), resetForm(), submit(), validate(), pickColor(), uid()

### Community 23 - "main.py"
Cohesion: 0.15
Nodes (18): _cohort_filename(), dataset_export_csv(), dataset_export_xlsx(), _download(), download_sample(), export_pdf(), _export_snapshot(), export_xlsx() (+10 more)

## Knowledge Gaps
- **1 isolated node(s):** `set-timetable`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 201 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Rules` connect `Rules` to `dataio.py`, `excel.py`, `solver.py`, `load_sample`, `main.py`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **Are the 12 inferred relationships involving `Rules` (e.g. with `import_files()` and `_free_hours()`) actually correct?**
  _`Rules` has 12 INFERRED edges - model-reasoned connections that need verification._
- **What connects `set-timetable` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `DataPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05833905284831846 - nodes in this community are weakly interconnected._
- **Why does `react` connect `DataPage.tsx` to `main.tsx`, `TimetablePage.tsx`, `main.tsx`, `api.ts`, `RulesPage.tsx`, `Autosave.tsx`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **Are the 8 inferred relationships involving `Dataset` (e.g. with `_counts()` and `dataset_to_tables()`) actually correct?**
  _`Dataset` has 8 INFERRED edges - model-reasoned connections that need verification._
- **Should `dataio.py` be split into smaller, more focused modules?**
  _Cohesion score 0.061072261072261075 - nodes in this community are weakly interconnected._