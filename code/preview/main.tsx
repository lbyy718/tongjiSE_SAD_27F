import { createRoot } from 'react-dom/client';
import { App } from '../src/client/App';
import { workspaceRepo } from '../src/client/workspace';

const root = document.getElementById('root');
if (!root) throw new Error('TraceSpace preview root is missing');
createRoot(root).render(<App repo={workspaceRepo()} />);
