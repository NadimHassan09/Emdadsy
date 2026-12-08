import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { WorkflowsApi, type WorkflowTimelineTask } from '../api/workflows';
import { PANEL_CARD_CLASS, PANEL_TITLE_CLASS } from './FilterPanel';
import { QK } from '../constants/query-keys';
import { formatTaskDateTime } from '../lib/task-details-helpers';
import {
  formatTaskDuration,
  isTaskTimingCompleteStatus,
  taskDurationMs,
  taskEndedAtIso,
  taskStartedAtIso,
  toTaskMs,
} from '../lib/task-timing';
import { taskAssignedWorkerLabel } from '../lib/task-worker-label';
import { tr } from '../lib/ui-text';

/** Timer starts when the task is assigned (fallback: started), stops at completion. */
function taskStartMs(task: WorkflowTimelineTask): number | null {
  return toTaskMs(taskStartedAtIso(task));
}

function TaskTimer({ task, now }: { task: WorkflowTimelineTask; now: number }) {
  const elapsed = taskDurationMs(task, now);
  if (elapsed == null) return null;
  const completed = isTaskTimingCompleteStatus(task.status);

  return (
    <div
      className={`mt-2 inline-flex self-center items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] tabular-nums ${
        completed
          ? 'bg-status-success-bg text-status-success-fg'
          : 'bg-status-warning-bg text-status-warning-fg'
      }`}
      title={completed ? tr('Total task duration', 'إجمالي مدة المهمة') : tr('Time since assignment (live)', 'الوقت منذ التعيين (مباشر)')}
    >
      <svg viewBox="0 0 20 20" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="10" cy="10" r="7.2" />
        <path d="M10 6.4v4l2.6 1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {formatTaskDuration(elapsed)}
    </div>
  );
}

function TaskDateRange({ task }: { task: WorkflowTimelineTask }) {
  const startedIso = taskStartedAtIso(task);
  const endedIso = taskEndedAtIso(task);
  if (!startedIso && !endedIso) return null;

  return (
    <div className="mt-2 space-y-0.5 text-[11px] leading-snug text-text-muted">
      {startedIso ? (
        <div>{tr('Started:', 'البدء:')}{' '}
          <span className="font-medium text-text-strong">{formatTaskDateTime(startedIso)}</span>
        </div>
      ) : null}
      {endedIso ? (
        <div>{tr('Ended:', 'الانتهاء:')}{' '}
          <span className="font-medium text-text-strong">{formatTaskDateTime(endedIso)}</span>
        </div>
      ) : null}
    </div>
  );
}

function blockedTitle(code: string | null | undefined): string {
  switch (code?.trim()) {
    case 'NOT_ON_WORKFLOW_FRONT':
      return tr('Waiting for an earlier workflow step — see order timeline.', 'بانتظار خطوة سابقة في سير العمل — راجع المخطط الزمني للطلب.');
    case 'WORKER_MISSING_REQUIRED_SKILLS':
      return tr('Assigned worker does not meet certified skills for this task.', 'العامل المعيَّن لا يملك المهارات المعتمدة لهذه المهمة.');
    case 'ASSIGNMENT_REQUIRED_FOR_SKILLS':
      return tr('Assign a worker before this skilled step can run.', 'عيّن عاملًا قبل تشغيل هذه الخطوة التي تتطلب مهارة.');
    default:
      return code?.trim() ? tr(`Blocked: ${code}`, `محظور: ${code}`) : tr('Not on the current workflow frontier.', 'ليست ضمن الخطوات الحالية لسير العمل.');
  }
}

function prettyTaskType(taskType: string): string {
  switch (taskType) {
    case 'receiving':
      return tr('Receiving', 'الاستلام');
    case 'putaway':
      return tr('Putaway', 'التخزين');
    case 'putaway_quarantine':
      return tr('Putaway (Quarantine)', 'التخزين (الحجر)');
    case 'pick':
      return tr('Pick', 'الالتقاط');
    case 'pack':
      return tr('Pack', 'التغليف');
    case 'shipping_details':
      return tr('Shipping details', 'تفاصيل الشحن');
    case 'dispatch':
      return tr('Dispatch', 'الإرسال');
    case 'qc':
      return 'QC';
    case 'routing':
      return tr('Routing', 'التوجيه');
    default:
      return taskType.replace(/_/g, ' ');
  }
}

function prettyStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

function isCompletedStatus(status: string): boolean {
  return ['completed', 'done', 'shipped', 'approved', 'closed'].includes(status);
}

function isActiveStatus(status: string): boolean {
  return ['in_progress', 'assigned', 'picking', 'packing', 'pending'].includes(status);
}

function taskSequence(referenceType: 'inbound_order' | 'outbound_order') {
  return referenceType === 'inbound_order'
    ? ['receiving', 'qc', 'putaway', 'putaway_quarantine', 'routing', 'dispatch']
    : ['pick', 'pack', 'shipping_details', 'dispatch', 'routing'];
}

function workflowState(task: WorkflowTimelineTask): 'completed' | 'active' | 'pending' {
  if (isCompletedStatus(task.status)) return 'completed';
  if (task.is_current_runnable || isActiveStatus(task.status)) return 'active';
  return 'pending';
}

function StepIcon({ state }: { state: 'completed' | 'active' | 'pending' }) {
  if (state === 'completed') {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.25">
        <path d="m4.5 10.5 3.2 3.2L15.5 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (state === 'active') {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9">
        <circle cx="10" cy="10" r="7.2" />
        <path d="M10 6.4v4.2l2.8 1.9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
      <circle cx="10" cy="10" r="3.2" />
    </svg>
  );
}

export function WorkflowOrderTimeline({
  referenceType,
  referenceId,
  enabled,
  companyIdOverride,
}: {
  referenceType: 'inbound_order' | 'outbound_order';
  referenceId: string;
  enabled: boolean;
  companyIdOverride?: string;
}) {
  const q = useQuery({
    queryKey: QK.workflows.workflowTimelineByRef(referenceId),
    queryFn: () => WorkflowsApi.getTimeline(referenceType, referenceId, companyIdOverride),
    enabled: enabled && !!referenceId,
  });

  const [now, setNow] = useState(() => Date.now());
  // Tick once per second only while at least one task is still running (assigned but not done).
  const hasRunningTimer = (q.data?.tasks ?? []).some(
    (t) => taskStartMs(t) != null && !isTaskTimingCompleteStatus(t.status),
  );
  useEffect(() => {
    if (!hasRunningTimer) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [hasRunningTimer]);

  if (!enabled || !referenceId) return null;
  if (q.isLoading)
    return <p className="mt-4 text-xs text-text-muted">{tr('Loading workflow timeline…', 'جارٍ تحميل المخطط الزمني لسير العمل…')}</p>;
  if (q.isError || !q.data)
    return <p className="mt-4 text-xs text-status-danger-fg">{tr('Could not load workflow timeline.', 'تعذر تحميل المخطط الزمني لسير العمل.')}</p>;

  const wf = q.data.workflowInstance;
  const tasksRaw = q.data.tasks ?? [];
  if (!wf && tasksRaw.length === 0) return null;

  const seq = taskSequence(referenceType);
  const tasks = [...tasksRaw].sort((a, b) => {
    const ai = seq.indexOf(a.taskType);
    const bi = seq.indexOf(b.taskType);
    const ax = ai >= 0 ? ai : Number.MAX_SAFE_INTEGER;
    const bx = bi >= 0 ? bi : Number.MAX_SAFE_INTEGER;
    return ax - bx;
  });

  return (
    <section className={PANEL_CARD_CLASS}>
      <h2 className={PANEL_TITLE_CLASS}>{tr('Workflow timeline', 'المخطط الزمني لسير العمل')}</h2>
      <div className="mt-4 flex justify-center overflow-x-auto pb-1">
        <ol className="flex w-max items-stretch gap-0">
          {tasks.map((t, idx) => {
            const state = workflowState(t);
            const assigneeLabel = taskAssignedWorkerLabel(t.assignments);
            const done = state === 'completed';
            const active = state === 'active';
            const toneNode = done
              ? 'border-status-success-border bg-status-success-bg text-status-success-fg'
              : active
                ? 'border-status-warning-border bg-status-warning-bg text-status-warning-fg'
                : 'border-border bg-surface-sunken text-text-faint';
            const toneCard = done
              ? 'border-status-success-border bg-status-success-bg/70'
              : active
                ? 'border-status-warning-border bg-status-warning-bg/80 ring-1 ring-inset ring-status-warning-border/50'
                : 'border-border bg-surface-sunken/80';
            const connectorDone = idx < tasks.length - 1 && done;
            return (
              <li key={t.id} className="flex items-stretch">
                <div className="flex w-[18rem] flex-col pr-4">
                  <div className="mb-2 flex items-center justify-center gap-2 text-center">
                    <span
                      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${toneNode}`}
                      title={state}
                    >
                      <StepIcon state={state} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-text-strong">{prettyTaskType(t.taskType)}</div>
                      <div className="truncate text-[11px] uppercase tracking-wide text-text-muted">{prettyStatus(t.status)}</div>
                    </div>
                  </div>
                  <div className={`flex flex-1 flex-col rounded-lg border p-3 text-center text-xs ${toneCard}`}>
                    <div className="text-text-muted">{tr('Assigned:', 'معيَّن إلى:')}{' '}
                      <span className="font-medium text-text-strong">
                        {assigneeLabel === '—' ? tr('Unassigned', 'غير معيَّن') : assigneeLabel}
                      </span>
                    </div>
                    <TaskTimer task={t} now={now} />
                    <TaskDateRange task={t} />
                    <div className="mt-2 flex items-center justify-center gap-3">
                      <Link
                        to={
                          companyIdOverride
                            ? `/tasks/${t.id}?companyId=${encodeURIComponent(companyIdOverride)}`
                            : `/tasks/${t.id}`
                        }
                        className="font-medium text-text-link hover:underline"
                      >{tr('Open task', 'فتح المهمة')}</Link>
                      {!t.is_current_runnable && state === 'pending' ? (
                        <span className="cursor-help text-text-muted underline decoration-dotted" title={blockedTitle(t.runnability_blocked_reason ?? null)}>{tr('blocked', 'محظور')}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
                {idx < tasks.length - 1 ? (
                  <div className="mt-4 mr-4 h-0.5 w-16 shrink-0">
                    <div className={`h-full rounded ${connectorDone ? 'bg-status-success-border' : 'bg-border'}`} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
      {tasks.length === 0 && wf ? (
        <p className="mt-2 text-xs text-text-muted">{tr('No tasks recorded.', 'لا توجد مهام مسجلة.')}</p>
      ) : null}
    </section>
  );
}
