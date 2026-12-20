# Graph Report - timetable_app  (2026-12-20)

## Corpus Check
- 43 files · ~45,711 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 17 file(s) not represented in the graph (top: .csv 14, (none) 2, .lock 1)

## Summary
- 573 nodes · 1342 edges · 26 communities (23 shown, 3 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 41 edges (avg confidence: 0.91)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `c44f9fd0`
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
- watchLocalBuild
- solver.py
- rules.py
- load_sample
- dataset.py
- SET Timetable Generator
- Rules
- Sample data files
- AddCourseDrawer
- main.py
- set-timetable
- api_not_found

## God Nodes (most connected - your core abstractions)
1. `Rules` - 34 edges
2. `Dataset` - 27 edges
3. `CourseEntry()` - 25 edges
4. `import_files()` - 19 edges
5. `build_and_solve()` - 19 edges
6. `SessionsTab()` - 17 edges
7. `health()` - 17 edges
8. `react` - 17 edges
9. `current()` - 16 edges
10. `DataPage()` - 15 edges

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

## Communities (26 total, 3 thin omitted)

### Community 0 - "DataPage.tsx"
Cohesion: 0.05
Nodes (74): DraftSession, Dataset, ORIGINAL_PALETTE, ROOM_TYPES, RoomType, Rules, SessionSpec, clearEntryDrafts() (+66 more)

### Community 1 - "dataio.py"
Cohesion: 0.06
Nodes (36): _build_cohorts(), _build_lecturers(), _build_rooms(), _build_sessions(), staff(), build_workbook(), _cell(), _ci_lookup() (+28 more)

### Community 2 - "test_import_pipeline.py"
Cohesion: 0.08
Nodes (39): course_hours(), assert_clean(), client(), empty_client(), files_of(), upload(), current(), generate() (+31 more)

### Community 3 - "main.tsx"
Cohesion: 0.12
Nodes (20): devDependencies, @types/react@^18.3.3, @types/react-dom@^18.3.0, typescript@^5.5.4, vite@^5.4.2, @vitejs/plugin-react@^4.3.1, name, private (+12 more)

### Community 4 - "TimetablePage.tsx"
Cohesion: 0.19
Nodes (17): hh(), SessionRow, barClass(), Block, blocksFor(), Capacity(), CapacityReview(), Check() (+9 more)

### Community 5 - "main.tsx"
Cohesion: 0.12
Nodes (18): dependencies, react@^18.3.1, react-dom@^18.3.1, @tanstack/react-query@^5.59.0, @tanstack/react-router@^1.58.0, SaveFeedback(), dataRoute, diagnosticRoute (+10 more)

### Community 6 - "api.ts"
Cohesion: 0.10
Nodes (21): api, CellState, Counts, CourseHours, Day, DAYS, FormatGuide, Health (+13 more)

### Community 7 - "excel.py"
Cohesion: 0.10
Nodes (11): build_sheet(), build_staff_key_sheet(), build_utilization_sheet(), build_workbook_bytes(), cohort_blocks(), cohorts_from_results(), course_color(), prepare_for_print() (+3 more)

### Community 8 - "RulesPage.tsx"
Cohesion: 0.33
Nodes (10): GenerateButton(), usePending(), Diagnostics(), Card(), HourSelect(), Importance(), RulesPage(), edit() (+2 more)

### Community 9 - "Autosave.tsx"
Cohesion: 0.21
Nodes (12): drain(), flush(), Key, listeners, Pending, pending, publish(), queueSave() (+4 more)

### Community 10 - "Diagnostics.tsx"
Cohesion: 0.33
Nodes (6): Diagnostic, RetakerClash, Schedule, destinations, hour(), RetakerWarnings()

### Community 11 - "workbench-ui.cjs"
Cohesion: 0.12
Nodes (7): assert, { chromium }, { createInterface }, { once }, path, { spawn }, { test }

### Community 12 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, isolatedModules, jsx, lib, module, moduleResolution, noEmit, noUnusedLocals (+5 more)

### Community 14 - "watchLocalBuild"
Cohesion: 0.60
Nodes (5): watchLocalBuild(), assets(), busy(), check(), hasUnsavedChanges()

### Community 15 - "solver.py"
Cohesion: 0.10
Nodes (12): generate(), course_base(), dataset_to_inputs(), format_retaker_clash(), _pairs(), retaker_clash_details(), retaker_clashes(), Session (+4 more)

### Community 16 - "rules.py"
Cohesion: 0.12
Nodes (12): Lunch, MathWindow, OperatingHours, RetakerPreference, SpreadPreference, Unavailability, schedule(), test_consecutive_days_preferred_to_longer_gap() (+4 more)

### Community 17 - "load_sample"
Cohesion: 0.15
Nodes (10): dataset_health(), get_rules(), load_rules(), load_sample(), put_dataset(), put_rules(), reset_dataset(), reset_rules() (+2 more)

### Community 18 - "dataset.py"
Cohesion: 0.19
Nodes (8): Dataset, _free_hours(), health(), _longest_block(), _pct(), resolve_colors(), _room_hours(), room_utilization()

### Community 19 - "SET Timetable Generator"
Cohesion: 0.20
Nodes (9): Colours, Importing data (Excel / CSV), Known limits, Layout, Retakers, Run, SET Timetable Generator, Venue load (+1 more)

### Community 20 - "Rules"
Cohesion: 0.35
Nodes (14): Rules, build_and_solve(), resource(), resource_interval(), verify_split_pairs(), practical(), test_after_lunch_follows_changed_lunch_for_both_cohorts(), test_custom_hours_and_morning_can_differ_within_one_unit() (+6 more)

### Community 21 - "Sample data files"
Cohesion: 0.22
Nodes (8): Cohorts, Course Units, Folders, How an upload works, Lecturers, Regenerating these files, Rooms, Sample data files

### Community 22 - "AddCourseDrawer"
Cohesion: 0.39
Nodes (7): AddCourseDrawer(), makeRow(), resetForm(), submit(), validate(), pickColor(), uid()

### Community 23 - "main.py"
Cohesion: 0.17
Nodes (16): _cohort_filename(), dataset_export_csv(), dataset_export_xlsx(), _download(), download_sample(), export_pdf(), _export_snapshot(), export_xlsx() (+8 more)

## Knowledge Gaps
- **1 isolated node(s):** `set-timetable`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 188 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Rules` connect `Rules` to `dataio.py`, `excel.py`, `solver.py`, `rules.py`, `load_sample`, `dataset.py`, `main.py`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Are the 15 inferred relationships involving `Rules` (e.g. with `import_files()` and `_free_hours()`) actually correct?**
  _`Rules` has 15 INFERRED edges - model-reasoned connections that need verification._
- **What connects `set-timetable` to the rest of the system?**
  _1 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `DataPage.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.05491268672417421 - nodes in this community are weakly interconnected._
- **Why does `react` connect `DataPage.tsx` to `main.tsx`, `TimetablePage.tsx`, `main.tsx`, `api.ts`, `RulesPage.tsx`, `Autosave.tsx`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **Are the 11 inferred relationships involving `Dataset` (e.g. with `_counts()` and `dataset_to_tables()`) actually correct?**
  _`Dataset` has 11 INFERRED edges - model-reasoned connections that need verification._
- **Should `dataio.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06299603174603174 - nodes in this community are weakly interconnected._