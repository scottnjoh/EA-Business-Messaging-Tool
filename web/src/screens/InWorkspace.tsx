import { Loading } from '../ui/Loading';
import { useAuth } from '../lib/auth';
import { CallsProvider } from '../lib/calls';
import { ChatProvider } from '../lib/chat';
import { LaterProvider } from '../lib/later';
import { MeetingsProvider } from '../lib/meetings';
import { AppShell } from './AppShell';
import { NoWorkspace } from './Workspaces';

/** The app itself. Everything inside a workspace starts afresh when you switch workspaces (the key). */
export function InWorkspace() {
  const { workspaces, workspace } = useAuth();
  if (workspaces === undefined) return <Loading />;
  if (!workspace) return <NoWorkspace />;
  return (
    <ChatProvider key={workspace.id}>
      <CallsProvider>
        <MeetingsProvider>
          <LaterProvider>
            <AppShell />
          </LaterProvider>
        </MeetingsProvider>
      </CallsProvider>
    </ChatProvider>
  );
}
