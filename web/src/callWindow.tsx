import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/ea-meet.css';
import './styles/app.css';
import { CallWindow } from './screens/calls/CallWindow';

/** The small call window of the Windows app: its own little page, so it opens fast and stays light. */
createRoot(document.getElementById('root')!).render(<CallWindow />);
