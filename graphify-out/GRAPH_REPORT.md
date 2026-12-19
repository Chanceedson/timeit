# Graph Report - timetable_app  (2026-12-19)

## Corpus Check
- 36 files · ~37,988 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .csv 14, (none) 2, .lock 1)

## Summary
- 483 nodes · 1081 edges · 25 communities (23 shown, 2 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 36 edges (avg confidence: 0.91)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `6e4fc6d6`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- DataPage.tsx
- dataio.py
- test_import_pipeline.py
- package.json
- rules.py
- main.py
- solver.py
- load_sample
- TimetablePage.tsx
- api.ts
- Autosave.tsx
- workbench-ui.cjs
- compilerOptions
- dataset.py
- excel.py
- main.tsx
- RulesPage.tsx
- generate
- Diagnostics.tsx
- SET Timetable Generator
- ImportTab.tsx
- Sample data files
- AddCourseDrawer
- api_not_found
- set-timetable

## God Nodes (most connected - your core abstractions)
1. `Dataset` - 23 edges
2. `Rules` - 22 edges
3. `CourseEntry()` - 20 edges
4. `import_files()` - 18 edges
5. `DataPage()` - 18 edges
6. `react` - 15 edges
7. `SessionsTab()` - 15 edges
8. `health()` - 14 edges
9. `generate()` - 14 edges
10. `upload()` - 13 edges

## Surprising Connections (you probably didn't know these)
- `test_weekly_hours()` --uses--> `Dataset`  [INFERRED]
  tests/test_workbench.py → app/dataset.py
- `empty_client()` --indirect_call--> `main()`  [INFERRED]
  tests/conftest.py → tools/make_samples.py
- `test_solver_status()` --indirect_call--> `main()`  [INFERRED]
  tests/test_workbench.py → tools/make_samples.py
- `main()` --uses--> `Dataset`  [INFERRED]
  tools/make_samples.py → app/dataset.py
- `main()` --calls--> `dataset_to_tables()`  [EXTRACTED]
  tools/make_samples.py → app/dataio.py

## Import Cycles
- None detected.

## Communities (25 total, 2 thin omitted)

### Community 0 - "DataPage.tsx"
Cohesion: 0.06
Nodes (64): react@^18.3.1, DraftSession, Dataset, ORIGINAL_PALETTE, ROOM_TYPES, RoomType, Rules, SessionSpec (+56 more)

### Community 1 - "dataio.py"
Cohesion: 0.07
Nodes (32): _build_cohorts(), _build_lecturers(), _build_rooms(), _build_sessions(), staff(), build_workbook(), _cell(), _ci_lookup() (+24 more)

### Community 2 - "test_import_pipeline.py"
Cohesion: 0.09
Nodes (33): course_hours(), assert_clean(), client(), empty_client(), files_of(), upload(), current(), generate() (+25 more)

### Community 3 - "package.json"
Cohesion: 0.11
Nodes (21): react-dom@^18.3.1, devDependencies, @types/react@^18.3.3, @types/react-dom@^18.3.0, typescript@^5.5.4, vite@^5.4.2, @vitejs/plugin-react@^4.3.1, name (+13 more)

### Community 4 - "rules.py"
Cohesion: 0.13
Nodes (7): Lunch, MathWindow, OperatingHours, RetakerPreference, SplitPracticals, SpreadPreference, Unavailability

### Community 5 - "main.py"
Cohesion: 0.17
Nodes (12): format_guide(), dataset_export_csv(), dataset_export_xlsx(), _download(), download_sample(), export_xlsx(), get_dataset(), import_format() (+4 more)

### Community 6 - "solver.py"
Cohesion: 0.15
Nodes (10): resolve_colors(), build_and_solve(), resource(), resource_interval(), course_base(), dataset_to_inputs(), _pairs(), Session (+2 more)

### Community 7 - "load_sample"
Cohesion: 0.15
Nodes (10): dataset_health(), get_rules(), load_rules(), load_sample(), put_dataset(), put_rules(), reset_dataset(), reset_rules() (+2 more)

### Community 8 - "TimetablePage.tsx"
Cohesion: 0.21
Nodes (15): hh(), SessionRow, useDismissOutside(), Block, blocksFor(), Check(), Grid(), HourMap() (+7 more)

### Community 9 - "api.ts"
Cohesion: 0.12
Nodes (13): CellState, CourseHours, Day, DAYS, FormatGuide, Health, Lecturer, Meta (+5 more)

### Community 10 - "Autosave.tsx"
Cohesion: 0.21
Nodes (12): drain(), flush(), Key, listeners, Pending, pending, publish(), queueSave() (+4 more)

### Community 11 - "workbench-ui.cjs"
Cohesion: 0.13
Nodes (7): assert, { chromium }, { createInterface }, { once }, path, { spawn }, { test }

### Community 12 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noUnusedLocals (+5 more)

### Community 13 - "dataset.py"
Cohesion: 0.36
Nodes (7): _free_hours(), health(), _longest_block(), _pct(), _room_hours(), room_utilization(), Rules

### Community 14 - "excel.py"
Cohesion: 0.29
Nodes (8): build_sheet(), build_staff_key_sheet(), build_utilization_sheet(), build_workbook_bytes(), cohorts_from_results(), course_color(), _single_label(), _staff_label()

### Community 15 - "main.tsx"
Cohesion: 0.18
Nodes (10): SaveFeedback(), dataRoute, diagnosticRoute, queryClient, rootRoute, router, rulesRoute, @tanstack/react-router (+2 more)

### Community 16 - "RulesPage.tsx"
Cohesion: 0.33
Nodes (10): GenerateButton(), usePending(), Diagnostics(), Card(), HourSelect(), Importance(), RulesPage(), edit() (+2 more)

### Community 17 - "generate"
Cohesion: 0.20
Nodes (4): generate(), retaker_clashes(), verify_no_conflicts(), verify_rules()

### Community 18 - "Diagnostics.tsx"
Cohesion: 0.22
Nodes (9): dependencies, @tanstack/react-query@^5.59.0, @tanstack/react-router@^1.58.0, api, Diagnostic, Schedule, destinations, @tanstack/react-query (+1 more)

### Community 19 - "SET Timetable Generator"
Cohesion: 0.20
Nodes (9): Colours, Importing data (Excel / CSV), Known limits, Layout, Retakers, Run, SET Timetable Generator, Venue load (+1 more)

### Community 20 - "ImportTab.tsx"
Cohesion: 0.28
Nodes (7): Counts, ImportIssue, ImportReport, ImportTab(), Issues(), Report(), TABLE_LABEL

### Community 21 - "Sample data files"
Cohesion: 0.22
Nodes (8): Cohorts, Folders, How an upload works, Lecturers, Regenerating these files, Rooms, Sample data files, Sessions

### Community 22 - "AddCourseDrawer"
Cohesion: 0.39
Nodes (7): AddCourseDrawer(), makeRow(), resetForm(), submit(), validate(), pickColor(), uid()

## Knowledge Gaps
- **1 isolated node(s):** `set-timetable`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 164 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `react` connect `DataPage.tsx` to `package.json`, `TimetablePage.tsx`, `Autosave.tsx`, `main.tsx`, `RulesPage.tsx`, `ImportTab.tsx`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Are the 9 inferred relationships involving `Dataset` (e.g. with `_counts()` and `dataset_to_tables()`) actually correct?**
  _`Dataset` has 9 INFERRED edges - model-reasoned connections that need verification._
- **What connects `set-timetable` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `DataPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.058823529411764705 - nodes in this community are weakly interconnected._
- **Why does `Dataset` connect `dataio.py` to `test_import_pipeline.py`, `main.py`, `solver.py`, `load_sample`, `dataset.py`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **Are the 13 inferred relationships involving `Rules` (e.g. with `import_files()` and `_free_hours()`) actually correct?**
  _`Rules` has 13 INFERRED edges - model-reasoned connections that need verification._
- **Should `dataio.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06949152542372881 - nodes in this community are weakly interconnected._