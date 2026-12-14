import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { get, type Approver, type Step } from './api';
import { Approvals } from './Approvals';
import { BriefFlow } from './BriefFlow';
import { Dashboard } from './Dashboard';
import { KnowledgeBase } from './KnowledgeBase';
import { NewBrief } from './NewBrief';
import { InventoryCatalog } from './InventoryCatalog';
import { AuthGate } from './AuthGate';
import { supabase } from './supabase';
import { WorkflowProgress } from './WorkflowProgress';
import './styles.css';

const NAV = [
  { href: '#/inventory', path: '/inventory', label: '1. Check inventory' },
  { href: '#/new', path: '/new', label: '2. New brief' },
  { href: '#/build', path: '/build', label: '3. Build plan' },
  { href: '#/approvals', path: '/approvals', label: '4. Approve' },
  { href: '#/', path: '/', label: 'Overview' },
  { href: '#/knowledge-base', path: '/knowledge-base', label: 'Knowledge base' },
];

function useHash() {
  const [hash, setHash] = useState(location.hash.slice(1) || '/');
  useEffect(() => {
    const onChange = () => setHash(location.hash.slice(1) || '/');
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

function App() {
  const hash = useHash();
  const authClient = supabase;
  const [approvers, setApprovers] = useState<Approver[]>([]);
  useEffect(() => { get<Approver[]>('/approvers').then(setApprovers).catch(() => setApprovers([])); }, []);
  const brief = hash.match(/^\/briefs\/([^/]+)(?:\/(\w+))?$/);
  const flowStage = brief?.[2] ?? (brief ? 'brief' : '');
  const activePath = flowStage === 'brief' ? '/new' : flowStage === 'inventory' ? '/inventory' : ['pricing','plan'].includes(flowStage) ? '/build' : flowStage ? '/approvals' : hash;
  const topStage = ({ '/inventory': 1, '/new': 2, '/build': 3, '/approvals': 4 } as Record<string, number>)[hash];

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">Planner Copilot</a>
          <nav aria-label="Main">
          {NAV.map((item) => <a key={item.href} href={item.href} aria-current={activePath === item.path ? 'page' : undefined}>{item.label}</a>)}
          {authClient && <button className="sidebar-signout" onClick={() => { void authClient.auth.signOut(); }}>Sign out</button>}
        </nav>
      </aside>
      <main className="page">
        {!brief && topStage && <WorkflowProgress active={topStage} />}
        {brief ? <BriefFlow key={brief[1]} id={brief[1]} step={brief[2] as Step | undefined} approvers={approvers} />
          : hash === '/inventory' ? <InventoryCatalog />
          : hash === '/new' ? <NewBrief />
          : hash === '/build' ? <Dashboard mode="build" />
          : hash === '/approvals' ? <Approvals />
          : hash === '/knowledge-base' ? <KnowledgeBase />
          : <Dashboard />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<AuthGate><App /></AuthGate>);
