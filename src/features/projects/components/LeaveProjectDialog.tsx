// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

'use client'

import { ConfirmDialog } from '@/shared/components/ConfirmDialog'
import type { useProjectLeave } from '../hooks/useProjectLeave'

/** "Leave this project?" (A-01). The words are the suite's; Orch-A01 approves any change. */
export function LeaveProjectDialog({ leave }: { leave: ReturnType<typeof useProjectLeave> }) {
  const name = leave.pending?.projectName ?? ''
  return (
    <ConfirmDialog
      isOpen={leave.pending !== null}
      title="Leave this project?"
      message={`You will no longer see “${name}” or be able to open it. Its owner can add you back at any time, without asking you.`}
      confirmLabel="Leave project"
      cancelLabel="Cancel"
      onConfirm={() => void leave.confirm()}
      onCancel={leave.cancel}
      variant="danger"
    />
  )
}
