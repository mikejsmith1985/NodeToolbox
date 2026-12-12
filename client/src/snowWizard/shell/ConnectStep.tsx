// ConnectStep.tsx — The Connect screen as a first-run checklist that shows one action at a time: put the SNow Wizard
// bookmark on the bookmarks bar, connect ServiceNow, then connect Jira. Each connection opens that system in a tab; the
// user clicks the bookmark there and comes straight back.

import { useEffect, useState } from 'react';

import BookmarkInstall from './BookmarkInstall.tsx';
import { useIsBookmarkDone } from './bookmarkSetup.ts';
import { describeConnection, type ConnectionState } from './wizardConnectionStore.ts';
import styles from './WizardShell.module.css';

/**
 * How long the Wizard waits for the bookmark click, in seconds. Mirrors the hello timeout that main.entry.tsx hands to
 * the transport (3 minutes); the page passes the real value in, this is only the fallback.
 */
export const DEFAULT_HELLO_WAIT_SECONDS = 180;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

interface ConnectStepProps {
  snowState: ConnectionState;
  jiraState: ConnectionState;
  snowUrl: string;
  jiraUrl: string;
  onConnectSnow: () => void;
  onConnectJira: () => void;
  /** Opens Settings, for a wrong ServiceNow or Jira address. */
  onOpenSettings: () => void;
  /** The transport's hello window in milliseconds, for the countdown. */
  helloTimeoutMs?: number;
}

/** "2:45" — the time left, counted down once a second from when the wait began. */
function CountdownText({ totalSeconds }: { totalSeconds: number }) {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timerId = setInterval(() => setNow(Date.now()), MILLISECONDS_PER_SECOND);
    return () => clearInterval(timerId);
  }, []);
  const secondsLeft = Math.max(0, totalSeconds - Math.floor((now - startedAt) / MILLISECONDS_PER_SECOND));
  const secondsPart = String(secondsLeft % SECONDS_PER_MINUTE).padStart(2, '0');
  return <>{`${Math.floor(secondsLeft / SECONDS_PER_MINUTE)}:${secondsPart}`}</>;
}

interface ConnectActionProps {
  systemLabel: string;
  systemUrl: string;
  connectionState: ConnectionState;
  isPrimary: boolean;
  waitSeconds: number;
  onConnect: () => void;
}

/** One system's status line, its problem if any, and the right button for where it is. */
function ConnectAction({ systemLabel, systemUrl, connectionState, isPrimary, waitSeconds, onConnect }: ConnectActionProps) {
  const isConnecting = connectionState.status === 'connecting';
  const isConnected = connectionState.status === 'connected';
  const buttonClass = isPrimary ? styles.primaryButton : styles.secondaryButton;
  return (
    <>
      <p className={styles.connectionLine} data-status={connectionState.status}>{describeConnection(systemLabel, connectionState)}</p>
      {connectionState.detail && <p className={styles.hint}>{connectionState.detail}</p>}
      {isConnecting ? (
        <>
          <p className={styles.hint}>
            In the {systemLabel} tab ({systemUrl}), sign in if asked, then click the SNow Wizard bookmark in that tab only.
            Time left: <CountdownText totalSeconds={waitSeconds} />
          </p>
          <div className={styles.actions}>
            <button type="button" className={styles.secondaryButton} onClick={onConnect}>{`Didn't work? Open ${systemLabel} again`}</button>
          </div>
        </>
      ) : !isConnected && (
        <div className={styles.actions}>
          <button type="button" className={buttonClass} onClick={onConnect}>{`Connect ${systemLabel}`}</button>
        </div>
      )}
    </>
  );
}

/** The Connect screen. Jobs on Home open once both rows say connected. */
export default function ConnectStep(props: ConnectStepProps) {
  const [isBookmarkDone, setIsBookmarkDone] = useIsBookmarkDone();
  const [isJiraFirst, setIsJiraFirst] = useState(false);
  const waitSeconds = props.helloTimeoutMs ? Math.round(props.helloTimeoutMs / MILLISECONDS_PER_SECOND) : DEFAULT_HELLO_WAIT_SECONDS;
  const isSnowConnected = props.snowState.status === 'connected';
  const isJiraConnected = props.jiraState.status === 'connected';
  // Jira is the current action once ServiceNow is done, or when the person chose to start with it.
  const isJiraCurrent = isBookmarkDone && !isJiraConnected && (isSnowConnected || isJiraFirst);
  const isSnowCurrent = isBookmarkDone && !isSnowConnected && !isJiraCurrent;

  return (
    <section className={styles.card} aria-labelledby="connect-heading">
      <h2 id="connect-heading" className={styles.cardTitle}>Connect to ServiceNow and Jira</h2>
      <p className={styles.hint}>Each system opens in its own tab, so your browser must allow pop-ups for this page.</p>
      <ol className={styles.checklist}>
        <li className={`${styles.checklistItem}`}>
          {isBookmarkDone ? (
            <>
              <span>✓ The SNow Wizard bookmark is on your bookmarks bar.</span>{' '}
              <button type="button" className={styles.linkButton} onClick={() => setIsBookmarkDone(false)}>Show me the bookmark again</button>
            </>
          ) : (
            <>
              <strong>Put the SNow Wizard button on your bookmarks bar</strong>
              <BookmarkInstall />
              <div className={styles.actions}>
                <button type="button" className={styles.primaryButton} onClick={() => setIsBookmarkDone(true)}>I've done this</button>
              </div>
            </>
          )}
        </li>
        <li className={`${styles.checklistItem} ${isSnowCurrent || isSnowConnected ? '' : styles.checklistItemFuture}`}>
          <strong>Connect ServiceNow</strong>
          {(isSnowCurrent || isSnowConnected) && (
            <ConnectAction systemLabel="ServiceNow" systemUrl={props.snowUrl} connectionState={props.snowState} isPrimary={isSnowCurrent}
              waitSeconds={waitSeconds} onConnect={props.onConnectSnow} />
          )}
        </li>
        <li className={`${styles.checklistItem} ${isJiraCurrent || isJiraConnected ? '' : styles.checklistItemFuture}`}>
          <strong>Connect Jira</strong>
          {(isJiraCurrent || isJiraConnected) && (
            <ConnectAction systemLabel="Jira" systemUrl={props.jiraUrl} connectionState={props.jiraState} isPrimary={isJiraCurrent}
              waitSeconds={waitSeconds} onConnect={props.onConnectJira} />
          )}
          {isBookmarkDone && isSnowCurrent && !isJiraConnected && (
            <>{' '}<button type="button" className={styles.linkButton} onClick={() => setIsJiraFirst(true)}>Connect Jira first instead</button></>
          )}
        </li>
      </ol>
      <p className={styles.hint}>
        Wrong address?{' '}
        <button type="button" className={styles.linkButton} onClick={props.onOpenSettings}>Settings</button> has both.
      </p>
    </section>
  );
}
