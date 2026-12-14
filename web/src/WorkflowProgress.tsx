import { briefUrl } from './api';

const STAGES = [
  { label: 'Check inventory', href: '#/inventory' },
  { label: 'New brief', href: '#/new' },
  { label: 'Build plan', href: '#/build' },
  { label: 'Approve', href: '#/approvals' },
];

export function WorkflowProgress({ active, proposalId }: { active: number; proposalId?: string }) {
  return <nav className="flow-progress" aria-label="Planning flow">{STAGES.map((stage, index) => {
    const href = proposalId ? [stage.href, briefUrl(proposalId, 'brief'), briefUrl(proposalId, 'plan'), briefUrl(proposalId, 'review')][index] : stage.href;
    return <a key={stage.label} href={href} aria-current={active === index + 1 ? 'step' : undefined} className={active === index + 1 ? 'active' : active > index + 1 ? 'complete' : ''}><span>{index + 1}</span>{stage.label}</a>;
  })}</nav>;
}
