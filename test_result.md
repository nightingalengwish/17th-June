#====================================================================================================
# START - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================

# THIS SECTION CONTAINS CRITICAL TESTING INSTRUCTIONS FOR BOTH AGENTS
# BOTH MAIN_AGENT AND TESTING_AGENT MUST PRESERVE THIS ENTIRE BLOCK

# Communication Protocol:
# If the `testing_agent` is available, main agent should delegate all testing tasks to it.
#
# You have access to a file called `test_result.md`. This file contains the complete testing state
# and history, and is the primary means of communication between main and the testing agent.
#
# Main and testing agents must follow this exact format to maintain testing data. 
# The testing data must be entered in yaml format Below is the data structure:
# 
## user_problem_statement: {problem_statement}
## backend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.py"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## frontend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.js"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## metadata:
##   created_by: "main_agent"
##   version: "1.0"
##   test_sequence: 0
##   run_ui: false
##
## test_plan:
##   current_focus:
##     - "Task name 1"
##     - "Task name 2"
##   stuck_tasks:
##     - "Task name with persistent issues"
##   test_all: false
##   test_priority: "high_first"  # or "sequential" or "stuck_first"
##
## agent_communication:
##     -agent: "main"  # or "testing" or "user"
##     -message: "Communication message between agents"

# Protocol Guidelines for Main agent
#
# 1. Update Test Result File Before Testing:
#    - Main agent must always update the `test_result.md` file before calling the testing agent
#    - Add implementation details to the status_history
#    - Set `needs_retesting` to true for tasks that need testing
#    - Update the `test_plan` section to guide testing priorities
#    - Add a message to `agent_communication` explaining what you've done
#
# 2. Incorporate User Feedback:
#    - When a user provides feedback that something is or isn't working, add this information to the relevant task's status_history
#    - Update the working status based on user feedback
#    - If a user reports an issue with a task that was marked as working, increment the stuck_count
#    - Whenever user reports issue in the app, if we have testing agent and task_result.md file so find the appropriate task for that and append in status_history of that task to contain the user concern and problem as well 
#
# 3. Track Stuck Tasks:
#    - Monitor which tasks have high stuck_count values or where you are fixing same issue again and again, analyze that when you read task_result.md
#    - For persistent issues, use websearch tool to find solutions
#    - Pay special attention to tasks in the stuck_tasks list
#    - When you fix an issue with a stuck task, don't reset the stuck_count until the testing agent confirms it's working
#
# 4. Provide Context to Testing Agent:
#    - When calling the testing agent, provide clear instructions about:
#      - Which tasks need testing (reference the test_plan)
#      - Any authentication details or configuration needed
#      - Specific test scenarios to focus on
#      - Any known issues or edge cases to verify
#
# 5. Call the testing agent with specific instructions referring to test_result.md
#
# IMPORTANT: Main agent must ALWAYS update test_result.md BEFORE calling the testing agent, as it relies on this file to understand what to test next.

#====================================================================================================
# END - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================



#====================================================================================================
# Testing Data - Main Agent and testing sub agent both should log testing data below this section
#====================================================================================================

user_problem_statement: |
  Add a new Fluency Assessment feature (Phase 1) to ENGWISH AI. It tests spoken English fluency
  across 4 skills (Listening 12 marks, Vocabulary 10, Grammar 6, Sentence Formation 8), grades
  via GPT, and produces a 0-100 score mapped to a level (Native/A1/A2/B1/B2/C1/C2/D1/D2/D3).
  Dashboard card shows current level + CTA. Pronunciation + Part B (3 AI calls) are Phase 2.

backend:
  - task: "Fluency assessment endpoints"
    implemented: true
    working: "NA"
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Added 5 endpoints under /api/fluency:
          - POST /api/fluency/start                  → generates fresh GPT pack (6+5+3+4 questions)
          - POST /api/fluency/{assessment_id}/complete → grades MCQs + free-text, computes weighted total
          - GET  /api/fluency/result/{assessment_id} → returns full result + pack + answers
          - GET  /api/fluency/current?guest_id=      → latest completed assessment summary (with trend)
          - GET  /api/fluency/history?guest_id=      → list of past assessments
          Reuses /api/say for listening clip TTS. Smoke-tested via curl — start works, completion
          grading returned balanced scores (67/100=B2 for realistic answers, 44/100=C2 for random).

frontend:
  - task: "Fluency Assessment intro / start screen"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/fluency/index.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true

  - task: "Fluency Assessment runner (Part A)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/fluency/assessment.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: |
          Single-screen runner walks user through 4 sections (Listening with audio playback up to
          3 plays, Vocab MCQ, Grammar MCQ, Sentence Formation). Progress bar, Back/Next nav, Quit
          confirmation. Submits answers on final Next → routes to result screen.

  - task: "Fluency Result screen"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/fluency/result/[id].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true

  - task: "Fluency History screen"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/fluency/history.tsx"
    stuck_count: 0
    priority: "medium"
    needs_retesting: true

  - task: "Dashboard Fluency card"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/index.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: true
    status_history:
      - working: "NA"
        agent: "main"
        comment: "Renders empty-state CTA when no assessment yet; renders big score + level badge + trend after first attempt."

metadata:
  created_by: "main_agent"
  version: "1.0"
  test_sequence: 1
  run_ui: false

test_plan:
  current_focus:
    - "Fluency Phase 2 — Pronunciation endpoint"
    - "Fluency Phase 2 — Part B setup / turn / end / finalize endpoints"
    - "Fluency Assessment runner with Pronunciation section"
    - "Part B Lobby + Call screens"
    - "Updated Result screen with Part B breakdown"
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
  - agent: "main"
    message: |
      PHASE 2 SHIPPED. Added pronunciation grading + 3 Part-B AI calls + finalize endpoint.
      Backend changes:
        - POST /api/fluency/{id}/pronunciation/{q_idx}     → Whisper STT + GPT 0-2 grade.
        - GET  /api/fluency/{id}/pronunciation/paragraphs  → returns 2 paragraphs for this assessment.
        - POST /api/fluency/{id}/partb/setup               → returns 3 scenarios (Customer / Job Interview / Agent).
        - POST /api/fluency/{id}/partb/{call_idx}/turn     → audio_b64 in → STT + AI reply + TTS audio out.
        - POST /api/fluency/{id}/partb/{call_idx}/end      → grades call 0-20, deducts 1 if <5min.
        - POST /api/fluency/{id}/finalize                  → combines Part A + Part B → final /100 result.
        - /complete now sets status="part_a_done" (not "completed"). /finalize is the new "done".
        - SPEC ENFORCED in system prompt: slow speech, neutral accent, short sentences, one Q at a time.
      Frontend changes:
        - assessment.tsx now has 5 sections (pronunciation Q1+Q2 added). Total = 20 Qs (was 18).
        - Submit Part A → route to /fluency/partb.
        - /fluency/partb shows 3 scenario cards + skip option.
        - /fluency/partb/[call] is the call screen with mic, 10-min countdown, transcript bubbles,
          end-call summary modal with per-skill breakdown.
        - Result screen now shows Part B call results section.
        - Intro screen no longer marks pronunciation "Phase 2".
      Please run BOTH backend (new endpoints) and a full E2E (Part A → Pronunciation → Part B → Result).
      Note: for Part B turns the listening transcript is long-lived in the doc; calls are reusable
      (user can re-take). Mic permissions handled via existing utils.
      Phase 1 tests (the prior 26 cases) should still pass — the only behaviour change is /complete
      now leaves status="part_a_done"; backwards compat needed only if older tests expected "completed".
