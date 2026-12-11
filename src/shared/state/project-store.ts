// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { create } from 'zustand'
import { persist, type PersistStorage } from 'zustand/middleware'
import { projectStorage, resetWithoutPersisting } from '@/features/account/lib/persistTarget'
import { accountHeldEditable } from '@/features/account/lib/accountHeld'
import type { Project, Sprint, ProductivityAdjustment, Milestone, ForecastInputs } from '@/shared/types'
import { STORAGE_KEY, getWorkspaceId, currentStorageRef, appendChangeLogEntry, type ChangeLogEntry } from './storage'
import { APP_VERSION } from '@/shared/constants'
import { type BurnUpConfig, DEFAULT_BURN_UP_CONFIG } from '@/shared/types/burn-up'
import { validateImportData, type ExportData } from './import-validation'
import { MAX_STRING_LENGTH } from './import-limits'
import { useForecastResultsStore } from './forecast-results-store'
import { useSettingsStore } from './settings-store'
import { toast } from 'sonner'
import {
  accessFromState,
  canDeleteProject,
  canEditProject,
  guardRefusalText,
  replaceAllBlockedIn,
  sameRoles,
  REPLACE_ALL_SHARED_TEXT,
  type ProjectAccess,
} from './project-access'
import { syncBus } from '@/shared/firebase/sync-bus'
import {
  applyImportDecisions,
  conflictsEqual,
  detectImportConflicts,
  nextCopyName,
  type ApplySmartImportArgs,
  type SmartImportOutcome,
  type ImportConflict,
  type ConflictAction,
  type ImportDecisionResult,
  type ParsedImportData,
  availableActions,
  hasMatchingExistingSprintId,
  hasUnmatchedExistingSprints,
} from './import-utils'
export { validateImportData, type ExportData } from './import-validation'

// ForecastInputs (session-only, per project, never persisted) moved to
// @/shared/types in v0.36.0 so deriveForecastInputs in shared/lib can take it
// as a parameter without shared/lib importing shared/state.

export interface ProjectState {
  projects: Project[]
  sprints: Sprint[]
  viewingProjectId: string | null // Shared across Sprint History and Forecast tabs
  forecastInputs: Record<string, ForecastInputs> // projectId -> inputs (session only)
  burnUpConfigs: Record<string, BurnUpConfig> // projectId -> config (session only)

  // Session-only handoff: when set true, the next ProjectsTab mount/render focuses the
  // new-project name input and immediately resets this flag. Used by the empty-state
  // "Create New Project" CTA on the Forecast tab to switch tabs AND focus the form.
  // Not persisted; not part of cloud sync.
  shouldFocusNewProjectForm: boolean

  // Workspace reconciliation tokens (persisted)
  _originRef: string
  _changeLog: ChangeLogEntry[]

  // Cloud sync flag (transient, not persisted)
  _isCloudUpdate: boolean

  // Cloud data hydration signal (transient, not persisted).
  // Set true once the first cloud load has SUCCEEDED in useCloudSync (including
  // the data-loss-guard bypass, which is a successful load of zero projects).
  // Until Brief 40 this meant "attempted, done" and turned true on a failed
  // load too — which let an import or an edit write against an empty docMetaRef
  // and reset shared projects' members. A failed load now leaves this false
  // until a retry succeeds (pitfall #88). Reset to false on cloud deactivate /
  // sign-out.
  cloudDataLoaded: boolean
  setCloudDataLoaded: (value: boolean) => void
  // The first cloud load's failure state (Brief 40; transient, not persisted).
  // cloudLoadRetrying: a TRANSIENT failure (the cloud can't be reached) and
  // useCloudSync is retrying. cloudLoadError: any other failure, held until the
  // user presses Try again; `code` is what the error panel shows. They choose
  // only the waiting panel's wording.
  cloudLoadRetrying: boolean
  setCloudLoadRetrying: (value: boolean) => void
  cloudLoadError: { code: string } | null
  setCloudLoadError: (value: { code: string } | null) => void
  // Try again. Bumps a counter that useCloudSync watches to wake whichever wait
  // its first-load loop is in; while an attempt is in flight it does nothing.
  cloudLoadRetryRequests: number
  requestCloudLoadRetry: () => void
  // The signed-in user's access to each cloud project, by project id (Brief 39;
  // transient: not persisted, not exported, never written to the cloud).
  // Derived by useCloudSync from each document's owner and members on the
  // first load and on EVERY snapshot — a role change alters only `members`, so
  // it arrives in a snapshot that changes no project at all.
  projectRoles: Record<string, ProjectAccess>
  setProjectRoles: (roles: Record<string, ProjectAccess>) => void

  // The account whose first cloud load last succeeded in this browser (Brief
  // 39, V1; persisted with the projects it describes, never exported or
  // written). '' when the stored projects are not a cloud view — local mode, or
  // a copy from before this field existed. useCloudSync clears the stored
  // projects before a different account's first load.
  cloudAccountId: string
  setCloudAccountId: (uid: string) => void
  clearProjectsOnAccountChange: () => void

  // Project actions
  addProject: (project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => void
  updateProject: (id: string, updates: Partial<Omit<Project, 'id' | 'createdAt'>>) => boolean
  deleteProject: (id: string) => boolean
  // Leave project (A-01): drop a project from THIS browser only, after its Leave succeeded. No
  // cloud delete (the rules refuse it to anyone but the owner), no _changeLog entry, no access
  // check. Idempotent: a cloud view may have dropped the project already.
  removeProjectLocally: (id: string) => void
  cloneProject: (sourceId: string) => string | null
  reorderProjects: (projectIds: string[]) => void
  setViewingProjectId: (id: string | null) => void

  // Sprint actions
  addSprint: (sprint: Omit<Sprint, 'id' | 'createdAt' | 'updatedAt'>) => boolean
  updateSprint: (id: string, updates: Partial<Omit<Sprint, 'id' | 'projectId' | 'createdAt'>>) => boolean
  deleteSprint: (id: string) => boolean
  toggleSprintIncluded: (id: string) => boolean

  // Productivity Adjustment actions
  addProductivityAdjustment: (
    projectId: string,
    adjustment: Omit<ProductivityAdjustment, 'id' | 'createdAt' | 'updatedAt'>
  ) => boolean
  updateProductivityAdjustment: (
    projectId: string,
    adjustmentId: string,
    updates: Partial<Omit<ProductivityAdjustment, 'id' | 'createdAt'>>
  ) => boolean
  deleteProductivityAdjustment: (projectId: string, adjustmentId: string) => boolean

  // Milestone actions
  addMilestone: (
    projectId: string,
    milestone: Omit<Milestone, 'id' | 'createdAt' | 'updatedAt'>
  ) => boolean
  updateMilestone: (
    projectId: string,
    milestoneId: string,
    updates: Partial<Omit<Milestone, 'id' | 'createdAt'>>
  ) => boolean
  deleteMilestone: (projectId: string, milestoneId: string) => boolean
  reorderMilestones: (projectId: string, milestoneIds: string[]) => boolean

  // Import/Export actions
  exportData: () => ExportData
  importDataAndSelectFirst: (data: ExportData, firstProjectId?: string) => void
  applySmartImport: (args: ApplySmartImportArgs) => SmartImportOutcome

  // Cloud sync actions
  // `roles`, when given, lands in the SAME set() as the projects: a project
  // newly shared with the user must never render before its role does.
  replaceProjectsFromCloud: (projects: Project[], sprints: Sprint[], roles?: Record<string, ProjectAccess>) => void

  // Sign-out action — zeros user-scoped data, preserves workspace identity tokens
  clearProjectsOnSignOut: () => void

  // Forecast input actions (session only)
  setForecastInput: <K extends keyof ForecastInputs>(projectId: string, field: K, value: ForecastInputs[K]) => void
  getForecastInputs: (projectId: string) => ForecastInputs

  // Burn-up config actions (session only)
  setBurnUpConfig: (projectId: string, config: BurnUpConfig) => void
  getBurnUpConfig: (projectId: string) => BurnUpConfig

  // Tab-switch focus handoff (session only — no cloud sync, not in partialize)
  setShouldFocusNewProjectForm: (value: boolean) => void
}

const generateId = () => crypto.randomUUID()
const now = () => new Date().toISOString()

const DEFAULT_FORECAST_INPUTS: ForecastInputs = {
  remainingBacklog: '',
  velocityMean: '',
  velocityStdDev: '',
  forecastMode: undefined,
  velocityEstimate: undefined,
  selectedCV: undefined,
}

// Lazily ensure _originRef is set (first structural mutation or export)
const ensureOriginRef = (state: { _originRef: string }): string =>
  state._originRef || getWorkspaceId()

/**
 * TRUE when this user may not make this change to this project — a change the
 * cloud would refuse (Brief 39 PR B). The UI never offers it; this is the
 * guarantee behind the UI. A refused change touches nothing and emits nothing.
 *
 * ⚠️ It SAYS so (V2). Every caller of a guarded mutator is the user's own action
 * — a form, a checkbox, a drag, a confirm dialog (the census, v3 §3.8) — and a
 * refusal of the user's own action is never silent. It lands here only when
 * the click raced a role change and reached a control the UI had not yet
 * disabled; the caller learns of it from the mutator's `false` and keeps
 * whatever the user typed.
 */
function refuses(
  state: { cloudDataLoaded: boolean; projectRoles: Record<string, ProjectAccess> },
  projectId: string | undefined,
  change: 'edit' | 'delete',
): boolean {
  if (projectId === undefined) return false
  const access = accessFromState(state, projectId)
  if (change === 'delete' ? canDeleteProject(access) : canEditProject(access)) return false
  console.warn(`Refused to ${change} project ${projectId}: this user's access is ${access}.`)
  toast.error(guardRefusalText(change, access))
  return true
}

// Emit sync bus event for a project change (skipped during cloud updates)
function emitProjectSave(projectId: string, isCloudUpdate: boolean): void {
  if (!isCloudUpdate) {
    syncBus.emit({ type: 'project:save', projectId })
  }
}

/**
 * TRUE when any conflict decided as `update` would no longer be OFFERED `update`,
 * re-evaluated against the sprint set at WRITE time.
 *
 * ⚠️ This is a SECOND, SEPARATE guard from the conflict re-detect, and it has to
 * be. `conflictsEqual` keys on (incomingId, type, existingId) and nothing else,
 * so a cloud snapshot delivered mid-preview (`replaceProjectsFromCloud`) can add
 * or remove a SPRINT — flipping the availability answer — without changing any
 * tuple. The re-detect passes, and the update would then run against exactly the
 * sprint set §4.1 exists to refuse.
 *
 * ⚠️ IT COMPOSES `availableActions` RATHER THAN MIRRORING IT, deliberately.
 * Two sprint predicates now bear on availability, and they combine as a
 * DISJUNCTION: `update` is refused when a sprint is unmatched OR when a name
 * conflict has lost its identity evidence. A hand-mirror here would invite the
 * conjunction, which refuses every update. Composing makes that unwritable —
 * there is no seam at which a second conjunct could be added. It also ends a
 * class of rot this file has seen three times: `availableActions`' own comment,
 * `updateWithheldForSprints`, and the slot-precedence note were all hand-mirrors
 * of the availability rule, and all three had gone stale.
 *
 * ⚠️ ONE BEHAVIOURAL DELTA, and it is a hardening: a crafted `decisions` map
 * marking `update` on a NON-Story-Map payload is now vetoed here. Previously it
 * passed this guard and reached the merge, which never re-checks `exportType`.
 * Not a live bug — decisions originate from a radiogroup that only offers
 * available actions — but defence-in-depth of the same kind as the
 * `local-restore-defensive` claw-backs.
 *
 * ⚠️ MILESTONES, AND WHY THIS GUARD STILL DOES NOT NEED THEM. This used to say
 * milestones were safe "ONLY because every milestone cell preserves", and that a
 * "take" cell would make them a second race. Since v0.44.0 one cell DOES take:
 * a matched milestone's backlogSize, from a Story Map v0.53.8+ file (SD-5). It
 * is still not a race this guard must cover, decided deliberately:
 *   - The sprint race matters because a mid-preview change can flip whether
 *     `update` is ALLOWED. No availability predicate reads a milestone, so no
 *     milestone change can flip that answer.
 *   - The preview never shows milestone figures, so a collaborator's edit that
 *     lands mid-preview is overwritten exactly as one made a minute before the
 *     preview opened would be: the user decided on the same information.
 *   - What the user is owed is a true account of what was overwritten, and the
 *     write-time disclosure gives it: every replaced figure, old → new, computed
 *     inside this same atomic set().
 * ⚠️ Re-open this if a milestone ever feeds `availableActions`, or if the preview
 * starts showing milestone figures — either makes the mid-preview timing matter.
 */
//
// ⚠️ BRIEF 39: IT ALSO VETOES `replace`, AND READS THE ROLE. `availableActions`
// now takes the user's access to the EXISTING project: a viewer is offered
// neither `update` nor `replace` (both write that project), and only an owner
// a name-conflict `replace` (A-01 R1: it overwrites the original in place, on
// a name match alone). The preview, the
// defaults and this write-time veto all compose the same predicate, so a
// crafted decision cannot get past a role the radiogroup would never offer.
function anyDecisionNowRefused(
  conflicts: ImportConflict[],
  decisions: Map<string, ConflictAction>,
  currentSprints: Sprint[],
  incoming: ParsedImportData,
  accessOf: (projectId: string) => ProjectAccess,
): boolean {
  return conflicts.some((c) => {
    const decision = decisions.get(c.incomingProject.id)
    if (decision !== 'update' && decision !== 'replace') return false
    return !availableActions(
      c.type,
      incoming.exportType,
      hasUnmatchedExistingSprints(currentSprints, incoming.sprints, c.existingProject.id, c.incomingProject.id),
      hasMatchingExistingSprintId(currentSprints, incoming.sprints, c.existingProject.id, c.incomingProject.id),
      accessOf(c.existingProject.id),
    ).includes(decision)
  })
}

/**
 * What a merge import writes to the cloud (Brief 39) — nothing else. Saved:
 * each project the import added, copied, replaced or updated. Deleted: none,
 * since v0.54.10 (A-01 D1): a replace keeps the existing id and is written in
 * place. Exported (v0.50.0) so the import's message names exactly the projects
 * the import wrote (D35), by the same rule.
 */
export function importWriteSet(
  mergedProjects: Project[],
  existingIds: Set<string>,
  result: ImportDecisionResult,
): { savedIds: string[]; deletedIds: string[] } {
  const savedIds = mergedProjects
    .map((p) => p.id)
    .filter((id) => !existingIds.has(id) || result.replacedExistingIds.has(id) || result.updatedExistingIds.has(id))
  return { savedIds, deletedIds: [] }
}

export const useProjectStore = create<ProjectState>()(
  persist(
    (set, get) => ({
      projects: [] as Project[],
      sprints: [] as Sprint[],
      viewingProjectId: null as string | null,
      forecastInputs: {} as Record<string, ForecastInputs>,
      burnUpConfigs: {} as Record<string, BurnUpConfig>,
      shouldFocusNewProjectForm: false,
      _originRef: '' as string,
      _changeLog: [] as ChangeLogEntry[],
      _isCloudUpdate: false,
      cloudDataLoaded: false,
      cloudLoadRetrying: false,
      cloudLoadError: null,
      cloudLoadRetryRequests: 0,
      projectRoles: {} as Record<string, ProjectAccess>,
      cloudAccountId: '' as string,

      setCloudDataLoaded: (value) => set({ cloudDataLoaded: value }),
      setCloudLoadRetrying: (value) => set({ cloudLoadRetrying: value }),
      setCloudLoadError: (value) => set({ cloudLoadError: value }),
      requestCloudLoadRetry: () => set((state) => ({ cloudLoadRetryRequests: state.cloudLoadRetryRequests + 1 })),
      // A no-op when nothing changed: every set() rewrites the persisted dataset.
      setProjectRoles: (roles) => {
        if (!sameRoles(get().projectRoles, roles)) set({ projectRoles: roles })
      },
      setCloudAccountId: (uid) => {
        if (get().cloudAccountId !== uid) set({ cloudAccountId: uid })
      },

      addProject: (projectData) => {
        const id = generateId()
        set((state) => ({
          projects: [
            ...state.projects,
            { ...projectData, id, createdAt: now(), updatedAt: now() },
          ],
          _originRef: ensureOriginRef(state),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'add', entity: 'project', id }),
        }))
        emitProjectSave(id, get()._isCloudUpdate)
      },

      updateProject: (id, updates) => {
        if (refuses(get(), id, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === id ? { ...p, ...updates, updatedAt: now() } : p
          ),
        }))
        emitProjectSave(id, get()._isCloudUpdate)
        return true
      },

      cloneProject: (sourceId) => {
        const state = get()
        const source = state.projects.find((p) => p.id === sourceId)
        if (!source) return null

        // Both the import copy path and the clone path share the same
        // "X - Copy (N)" naming convention via nextCopyName, and both truncate to
        // MAX_STRING_LENGTH: a source name near the limit, or a chain of clones,
        // would otherwise grow past what the importer accepts, and the export
        // holding it would not restore.
        // Trailing whitespace is trimmed (minor improvement over the prior inline walker).
        const existingNames = new Set(state.projects.map((p) => p.name))
        const newName = nextCopyName(source.name, existingNames, MAX_STRING_LENGTH)

        const newProjectId = generateId()
        const nowTime = now()

        set((s) => {
          const src = s.projects.find((p) => p.id === sourceId)
          if (!src) return s

          const clonedMilestones = (src.milestones || []).map((m) => ({
            ...m,
            id: generateId(),
            createdAt: nowTime,
            updatedAt: nowTime,
          }))
          const clonedAdjustments = (src.productivityAdjustments || []).map((a) => ({
            ...a,
            id: generateId(),
            createdAt: nowTime,
            updatedAt: nowTime,
          }))
          const sourceSprints = s.sprints.filter((sp) => sp.projectId === sourceId)
          const clonedSprints = sourceSprints.map((sp) => ({
            ...sp,
            id: generateId(),
            projectId: newProjectId,
            createdAt: nowTime,
            updatedAt: nowTime,
          }))

          const newProject: Project = {
            ...src,
            id: newProjectId,
            name: newName,
            milestones: clonedMilestones,
            productivityAdjustments: clonedAdjustments,
            createdAt: nowTime,
            updatedAt: nowTime,
          }

          const srcIndex = s.projects.findIndex((p) => p.id === sourceId)
          const newProjects = [...s.projects]
          newProjects.splice(srcIndex + 1, 0, newProject)

          return {
            projects: newProjects,
            sprints: [...s.sprints, ...clonedSprints],
            _originRef: ensureOriginRef(s),
            _changeLog: appendChangeLogEntry(s._changeLog, { op: 'add', entity: 'project', id: newProjectId }),
          }
        })

        emitProjectSave(newProjectId, get()._isCloudUpdate)
        return newProjectId
      },

      deleteProject: (id) => {
        if (refuses(get(), id, 'delete')) return false
        set((state) => {
          const { [id]: _forecastInputs, ...remainingForecastInputs } = state.forecastInputs
          const { [id]: _burnUpConfig, ...remainingBurnUpConfigs } = state.burnUpConfigs
          const remainingProjects = state.projects.filter((p) => p.id !== id)
          return {
            projects: remainingProjects,
            sprints: state.sprints.filter((s) => s.projectId !== id),
            forecastInputs: remainingForecastInputs,
            burnUpConfigs: remainingBurnUpConfigs,
            viewingProjectId:
              state.viewingProjectId === id
                ? (remainingProjects[0]?.id ?? null)
                : state.viewingProjectId,
            _changeLog: appendChangeLogEntry(state._changeLog, { op: 'delete', entity: 'project', id }),
          }
        })
        // Drop this project's run record and its per-project forecast view
        // state (target date, percentile selections, scope-growth toggles) —
        // the same reasoning that drops its forecastInputs above.
        useForecastResultsStore.getState().clearForProject(id)
        if (!get()._isCloudUpdate) {
          syncBus.emit({ type: 'project:delete', projectId: id })
        }
        return true
      },

      removeProjectLocally: (id) => {
        // deleteProject's set(), less its access check, its _changeLog entry and its cloud
        // delete; plus the project's role entry. Every part is a no-op when the project has
        // already gone, and the selection still moves off it.
        set((state) => {
          const { [id]: _forecastInputs, ...forecastInputs } = state.forecastInputs
          const { [id]: _burnUpConfig, ...burnUpConfigs } = state.burnUpConfigs
          const { [id]: _role, ...projectRoles } = state.projectRoles
          const projects = state.projects.filter((p) => p.id !== id)
          return {
            projects,
            sprints: state.sprints.filter((s) => s.projectId !== id),
            forecastInputs,
            burnUpConfigs,
            projectRoles,
            viewingProjectId: state.viewingProjectId === id ? (projects[0]?.id ?? null) : state.viewingProjectId,
          }
        })
        useForecastResultsStore.getState().clearForProject(id)
      },

      reorderProjects: (projectIds) => {
        // ACCT26 (D24 F6): signed in, the order is the account's, and cannot change before the account's settings
        // have been read (accountHeld.ts).
        if (!accountHeldEditable()) return
        set((state) => {
          const projectMap = new Map(state.projects.map((p) => [p.id, p]))
          return {
            projects: projectIds
              .map((id) => projectMap.get(id))
              .filter((p): p is Project => p !== undefined),
          }
        })
        // Never a project save (Brief 40, B3): each one rewrote the project from
        // this store a moment later, overwriting a collaborator's change made
        // just after the drag. ACCT26 (D24 F6): the order event instead. Signed
        // in, the sync writes the shown list to the account's `projectOrder`
        // alone (masked), so ids no longer rows are pruned; signed out nothing
        // listens, and the order is this browser store's array order.
        if (!get()._isCloudUpdate) syncBus.emit({ type: 'order:save' })
      },

      setViewingProjectId: (id) => set({ viewingProjectId: id }),

      addSprint: (sprintData) => {
        if (refuses(get(), sprintData.projectId, 'edit')) return false
        const id = generateId()
        set((state) => ({
          sprints: [
            ...state.sprints,
            { ...sprintData, id, createdAt: now(), updatedAt: now() },
          ],
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'add', entity: 'sprint', id }),
        }))
        emitProjectSave(sprintData.projectId, get()._isCloudUpdate)
        return true
      },

      updateSprint: (id, updates) => {
        const sprint = get().sprints.find((s) => s.id === id)
        if (refuses(get(), sprint?.projectId, 'edit')) return false
        const hasDateChange = 'customFinishDate' in updates && updates.customFinishDate !== sprint?.customFinishDate
        set((state) => ({
          sprints: state.sprints.map((s) =>
            s.id === id ? { ...s, ...updates, updatedAt: now() } : s
          ),
          ...(hasDateChange ? {
            _changeLog: appendChangeLogEntry(state._changeLog, { op: 'edit', entity: 'sprintDate', id }),
          } : {}),
        }))
        if (sprint) emitProjectSave(sprint.projectId, get()._isCloudUpdate)
        return true
      },

      deleteSprint: (id) => {
        const sprint = get().sprints.find((s) => s.id === id)
        if (refuses(get(), sprint?.projectId, 'edit')) return false
        set((state) => ({
          sprints: state.sprints.filter((s) => s.id !== id),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'delete', entity: 'sprint', id }),
        }))
        if (sprint) emitProjectSave(sprint.projectId, get()._isCloudUpdate)
        return true
      },

      toggleSprintIncluded: (id) => {
        const sprint = get().sprints.find((s) => s.id === id)
        if (refuses(get(), sprint?.projectId, 'edit')) return false
        set((state) => ({
          sprints: state.sprints.map((s) =>
            s.id === id
              ? { ...s, includedInForecast: !s.includedInForecast, updatedAt: now() }
              : s
          ),
        }))
        if (sprint) emitProjectSave(sprint.projectId, get()._isCloudUpdate)
        return true
      },

      addProductivityAdjustment: (projectId, adjustmentData) => {
        if (refuses(get(), projectId, 'edit')) return false
        const id = generateId()
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  productivityAdjustments: [
                    ...(p.productivityAdjustments || []),
                    { ...adjustmentData, id, createdAt: now(), updatedAt: now() },
                  ],
                  updatedAt: now(),
                }
              : p
          ),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'add', entity: 'adjustment', id }),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      updateProductivityAdjustment: (projectId, adjustmentId, updates) => {
        if (refuses(get(), projectId, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  productivityAdjustments: (p.productivityAdjustments || []).map((adj) =>
                    adj.id === adjustmentId
                      ? { ...adj, ...updates, updatedAt: now() }
                      : adj
                  ),
                  updatedAt: now(),
                }
              : p
          ),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      deleteProductivityAdjustment: (projectId, adjustmentId) => {
        if (refuses(get(), projectId, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  productivityAdjustments: (p.productivityAdjustments || []).filter(
                    (adj) => adj.id !== adjustmentId
                  ),
                  updatedAt: now(),
                }
              : p
          ),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'delete', entity: 'adjustment', id: adjustmentId }),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      addMilestone: (projectId, milestoneData) => {
        if (refuses(get(), projectId, 'edit')) return false
        const id = generateId()
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  milestones: [
                    ...(p.milestones || []),
                    { ...milestoneData, id, createdAt: now(), updatedAt: now() },
                  ],
                  updatedAt: now(),
                }
              : p
          ),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'add', entity: 'milestone', id }),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      updateMilestone: (projectId, milestoneId, updates) => {
        if (refuses(get(), projectId, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  milestones: (p.milestones || []).map((m) =>
                    m.id === milestoneId
                      ? { ...m, ...updates, updatedAt: now() }
                      : m
                  ),
                  updatedAt: now(),
                }
              : p
          ),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      deleteMilestone: (projectId, milestoneId) => {
        if (refuses(get(), projectId, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  milestones: (p.milestones || []).filter(
                    (m) => m.id !== milestoneId
                  ),
                  updatedAt: now(),
                }
              : p
          ),
          _changeLog: appendChangeLogEntry(state._changeLog, { op: 'delete', entity: 'milestone', id: milestoneId }),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      reorderMilestones: (projectId, milestoneIds) => {
        if (refuses(get(), projectId, 'edit')) return false
        set((state) => ({
          projects: state.projects.map((p) => {
            if (p.id !== projectId) return p
            const milestoneMap = new Map((p.milestones || []).map((m) => [m.id, m]))
            return {
              ...p,
              milestones: milestoneIds
                .map((id) => milestoneMap.get(id))
                .filter((m): m is Milestone => m !== undefined),
              updatedAt: now(),
            }
          }),
        }))
        emitProjectSave(projectId, get()._isCloudUpdate)
        return true
      },

      exportData: (): ExportData => {
        const state = get()
        const settings = useSettingsStore.getState()
        return {
          version: APP_VERSION,
          exportedAt: now(),
          projects: state.projects,
          sprints: state.sprints,
          _originRef: ensureOriginRef(state),
          _storageRef: currentStorageRef(),
          _changeLog: state._changeLog,
          ...(settings.exportName ? { _exportedBy: settings.exportName } : {}),
          ...(settings.exportId ? { _exportedById: settings.exportId } : {}),
        }
      },

      importDataAndSelectFirst: (data, firstProjectId) => {
        validateImportData(data)
        // Brief 39: Replace all deletes every project the file lacks, and only
        // a project's owner can delete it. While one shared with this user is
        // held, the cloud would refuse those deletes and the projects would
        // come back — so it is refused here (the preview disables it).
        const before = get()
        if (replaceAllBlockedIn(before)) {
          throw new Error(REPLACE_ALL_SHARED_TEXT)
        }
        const fileIds = new Set(data.projects.map((p) => p.id))
        const deletedIds = before.projects.map((p) => p.id).filter((id) => !fileIds.has(id))
        const originRef = data._originRef || getWorkspaceId()
        const importedLog = Array.isArray(data._changeLog) ? data._changeLog : []
        const newLog = appendChangeLogEntry(importedLog, {
          op: 'import',
          entity: 'dataset',
          source: 'file',
        })
        set(() => ({
          projects: data.projects,
          sprints: data.sprints,
          _originRef: originRef,
          _changeLog: newLog,
          viewingProjectId: firstProjectId ?? null,
          forecastInputs: {},
          burnUpConfigs: {},
        }))
        // Every project id is gone, so the whole record + view-state map goes
        // with them.
        useForecastResultsStore.getState().clearAll()
        // Replace-All discards old owner/members (the user explicitly chose to
        // wipe the workspace).
        syncBus.emit({ type: 'project:import', savedIds: [...fileIds], deletedIds })
      },

      applySmartImport: ({ incoming, decisions, freshConflicts, source }) => {
        // C22: Exhaustive switch. Adding a new exportType to ParsedImportData's
        // union becomes a compile error. TypeScript enforces exhaustiveness;
        // no runtime test needed.
        const changeLogSource = ((): string => {
          switch (source) {
            case 'spert-story-map':
              return 'spert-story-map'
            case 'spert-forecaster-project-export':
              return 'spert-forecaster-project-export'
            case 'legacy':
              return 'spert-legacy-export'
            default: {
              const _exhaustive: never = source
              return _exhaustive
            }
          }
        })()

        // outcome starts as failure; set to success only inside set() if no drift.
        // Cast is intentional — TypeScript narrows the let-initializer's literal
        // type to { ok: false } and cannot see the closure reassignment below,
        // which would prevent .result access in the success branch.
        let outcome = { ok: false, reason: 'workspace-changed' } as SmartImportOutcome
        let writes: { savedIds: string[]; deletedIds: string[] } = { savedIds: [], deletedIds: [] }
        set((state) => {
          // C28/H1: Re-detect conflicts against state.projects AT WRITE TIME.
          // Closes the concurrent-delete drift window between the hook's
          // stale-data guard and this write.
          const currentConflicts = detectImportConflicts(incoming, state.projects)
          if (!conflictsEqual(currentConflicts, freshConflicts)) {
            // Workspace changed between hook's guard and this write. No-op.
            return state
          }
          // ⚠️ SECOND, SEPARATE GUARD — see anyDecisionNowRefused above.
          if (anyDecisionNowRefused(currentConflicts, decisions, state.sprints, incoming, (id) => accessFromState(state, id))) {
            // Same downgrade as tuple drift: the hook resets the file input,
            // so nobody is stranded. Brief 39: when the decision would pass
            // with full access, it was the user's access that changed (a role
            // dropped while the preview was open), and the hook says so.
            if (!anyDecisionNowRefused(currentConflicts, decisions, state.sprints, incoming, () => 'owner')) {
              outcome = { ok: false, reason: 'access-changed' }
            }
            return state
          }
          const { mergedProjects, mergedSprints, result } = applyImportDecisions(
            state.projects,
            state.sprints,
            incoming,
            decisions,
            currentConflicts,
          )
          outcome = { ok: true, result }

          const existingIds = new Set(state.projects.map((p) => p.id))
          writes = importWriteSet(mergedProjects, existingIds, result)
          const forecastInputs = { ...state.forecastInputs }
          const burnUpConfigs = { ...state.burnUpConfigs }

          // N-C-1: Defensive clear for all genuinely-new project IDs. Covers
          // 'added' and 'copy'.
          //
          // Per-project entity treatment:
          //   Sprint history:           substituted from incoming, re-keyed to the kept id (replace);
          //                             fresh IDs (copy)
          //   Milestones:               substituted from incoming (replace); fresh IDs (copy)
          //   Productivity adjustments: substituted from incoming (replace) — EXCEPT a Story Map
          //                             replace, which keeps the existing ones, as it keeps the
          //                             project dates and unit (SD-6, replacementProject);
          //                             fresh IDs (copy)
          //   Forecast inputs:          preserved for every replace (the id is kept, v0.54.10);
          //                             BLANK for copies (deliberate — C11).
          //   Burn-up configurations:   CLEARED for ALL replaced IDs; untouched preserved.
          for (const p of mergedProjects) {
            if (!existingIds.has(p.id)) {
              delete forecastInputs[p.id]
              delete burnUpConfigs[p.id]
            }
          }
          // burnUpConfigs selective clear for replaced project slots.
          // ⚠️ replacedExistingIds ONLY — an updated project keeps its burn-up
          // configurations (C18). That is the whole point of `update`: the
          // forecasting setup survives. updatedExistingIds is a DISTINCT set
          // for exactly this reason and must never be merged into this one.
          for (const existingId of result.replacedExistingIds) {
            delete burnUpConfigs[existingId]
          }
          // C7: viewingProjectId needs no reconciliation: no project's id
          // changes in a merge import (v0.54.10).
          return {
            projects: mergedProjects,
            sprints: mergedSprints,
            _originRef: ensureOriginRef(state),
            _changeLog: appendChangeLogEntry(state._changeLog, {
              op: 'merge-import',
              entity: 'dataset',
              source: changeLogSource,
            }),
            forecastInputs,
            burnUpConfigs,
          }
        })
        // Forecast run record + view state for every replaced project slot.
        // A replaced project's data is substituted wholesale from the incoming
        // file, so a record describing the OLD contents would be served under
        // the new ones. Mirrors the burnUpConfigs clear above, which uses the
        // same replacedExistingIds set for the same reason.
        if (outcome.ok) {
          const forecastResults = useForecastResultsStore.getState()
          for (const existingId of outcome.result.replacedExistingIds) {
            forecastResults.clearForProject(existingId)
          }
          // ⚠️ An updated project clears its stale RUN but keeps its viewState.
          // The run is invalid (the sprint set moved); the view — target date,
          // selected milestone, scope-growth settings — is the user's own
          // configuration and is precisely what `update` exists to preserve.
          for (const existingId of outcome.result.updatedExistingIds) {
            forecastResults.clearRecordForProject(existingId)
          }
          // Tile colour and archive are keyed by project id, which a replace now
          // keeps (v0.54.10), so they stay with the project with nothing to move
          // (D36's move went with the id change).
        }
        // C28: syncBus only fires on success. A no-op set() should not trigger
        // cloud sync of unchanged data.
        if (outcome.ok) {
          syncBus.emit({ type: 'project:import', ...writes })
        }
        return outcome
      },

      replaceProjectsFromCloud: (projects, sprints, roles) => {
        set({
          projects,
          sprints,
          ...(roles === undefined ? {} : { projectRoles: roles }),
          _isCloudUpdate: true,
        })
        // Defer reset so all synchronous Zustand subscribers see the flag
        queueMicrotask(() => set({ _isCloudUpdate: false }))
      },

      clearProjectsOnSignOut: () => {
        // Zero user-scoped data so the next browser user cannot see the
        // previous user's cloud projects. Preserves _originRef (browser-
        // scoped workspace identity, used for cross-import reconciliation;
        // not user-identifying on its own). Clears _changeLog (v0.28.3 L2):
        // although ChangeLogEntry has no actor field, the timeline of
        // operations fingerprints the prior user's activity on shared
        // devices and would otherwise leak into the next user's exports.
        // Does NOT emit to syncBus: the sign-out path stops sync before
        // this fires, and a cloud-side 'project:delete' storm is not the
        // intent. Never written to `spert-data`, whatever the persist
        // target (FX1, `resetWithoutPersisting`): it empties MEMORY only.
        resetWithoutPersisting(['projects'], () => set({
          projects: [],
          sprints: [],
          viewingProjectId: null,
          forecastInputs: {},
          burnUpConfigs: {},
          _changeLog: [],
          cloudDataLoaded: false,
          cloudLoadRetrying: false,
          cloudLoadError: null,
          projectRoles: {},
          cloudAccountId: '',
        }))
        // Same rationale, one store over: the run record holds a previous
        // user's raw trial arrays, and the view-state map holds their target
        // dates and percentile selections. Called from all three of this
        // action's call sites — sign-out and both cloud→local switches — and
        // through clearProjectsOnAccountChange (Brief 39).
        useForecastResultsStore.getState().clearAll()
      },

      // Brief 39, V1: another account is about to load in this browser. The
      // project store's part of the sign-out clear — what one user may not see,
      // the next account may not either. The caller (useCloudSync, at the start
      // of the new account's sync) also discards the previous account's
      // simulations and clears Export Attribution, as a sign-out does; the
      // storage mode stays as it is (the new account is mid-load).
      clearProjectsOnAccountChange: () => get().clearProjectsOnSignOut(),

      setForecastInput: (projectId, field, value) =>
        set((state) => ({
          forecastInputs: {
            ...state.forecastInputs,
            [projectId]: {
              ...(state.forecastInputs[projectId] || DEFAULT_FORECAST_INPUTS),
              [field]: value,
            },
          },
        })),

      getForecastInputs: (projectId) => {
        const state = get()
        return state.forecastInputs[projectId] || DEFAULT_FORECAST_INPUTS
      },

      setBurnUpConfig: (projectId, config) =>
        set((state) => ({
          burnUpConfigs: {
            ...state.burnUpConfigs,
            [projectId]: config,
          },
        })),

      getBurnUpConfig: (projectId) => {
        const state = get()
        return state.burnUpConfigs[projectId] || DEFAULT_BURN_UP_CONFIG
      },

      // Pure session-state setter — does NOT emit to syncBus (no cloud round-trip for UI flags).
      setShouldFocusNewProjectForm: (value) => set({ shouldFocusNewProjectForm: value }),
    }),
    {
      name: STORAGE_KEY,
      // ACCT26 (v0.56.0): routed by the session, never by a mode. Signed out, `spert-data` is this browser's own
      // store; restoring and signed in, the project store persists nowhere (persistTarget.ts, BUILD-SPEC §3).
      storage: projectStorage as unknown as PersistStorage<ProjectState>,
      // Persist projects, sprints, and workspace reconciliation tokens
      partialize: (state) => ({
        projects: state.projects,
        sprints: state.sprints,
        _originRef: state._originRef,
        _changeLog: state._changeLog,
        // Brief 39: which account the stored projects are the cloud view of.
        cloudAccountId: state.cloudAccountId,
      } as ProjectState),
    }
  )
)

// Selectors
export const selectActiveProject = (state: ProjectState): Project | undefined =>
  state.projects[0]

/**
 * The viewed project among `state.projects`, IGNORING ARCHIVE: `viewingProjectId` if that project
 * is in the list, else the first. Renamed in v0.50.0 (it was `selectViewingProject`) so that `tsc`
 * listed every reader. ⚠️ Not for a screen: what Sprint History, Forecast and Connect AI show is
 * archive-aware, and is `resolveViewedProject` / `useViewedProject` (`./viewed-project`), which
 * apply this rule to the UNARCHIVED projects. This store alone cannot know what is archived: the
 * map is this person's, in the settings store.
 */
export const selectViewingProjectIgnoringArchive = (
  state: Pick<ProjectState, 'projects' | 'viewingProjectId'>,
): Project | undefined => {
  if (state.viewingProjectId) {
    return state.projects.find((p) => p.id === state.viewingProjectId) || state.projects[0]
  }
  return state.projects[0]
}

export const selectProjectSprints = (projectId: string) => (state: ProjectState): Sprint[] =>
  state.sprints.filter((s) => s.projectId === projectId)

export const selectIncludedSprints = (projectId: string) => (state: ProjectState): Sprint[] =>
  state.sprints.filter((s) => s.projectId === projectId && s.includedInForecast)

export const selectProjectAdjustments =
  (projectId: string) =>
  (state: ProjectState): ProductivityAdjustment[] => {
    const project = state.projects.find((p) => p.id === projectId)
    return project?.productivityAdjustments || []
  }

export const selectProjectMilestones =
  (projectId: string) =>
  (state: ProjectState): Milestone[] => {
    const project = state.projects.find((p) => p.id === projectId)
    return project?.milestones || []
  }
