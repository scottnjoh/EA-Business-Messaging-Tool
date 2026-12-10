import { avatarBackground, initials } from '../lib/avatar';
import { dotClass } from '../lib/presence';
import type { PresenceStatus, Profile } from '../lib/types';

/** The design's round avatar (".av") with initials or photo, and an optional presence dot. */
export function Avatar({
  person,
  size,
  status,
  radius,
}: {
  person: Pick<Profile, 'fullName' | 'color' | 'avatarUrl'>;
  size: number;
  status?: PresenceStatus;
  /** Corner radius in px for the design's rounded-square variant. */
  radius?: number;
}) {
  return (
    <span
      className="av"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.36),
        borderRadius: radius,
        background: person.avatarUrl ? `center/cover no-repeat url("${person.avatarUrl.replace(/["\\\n]/g, encodeURIComponent)}")` : avatarBackground(person.color),
      }}
      aria-hidden="true"
    >
      {person.avatarUrl ? null : initials(person.fullName)}
      {status ? <i className={`dot ${dotClass(status)}`} /> : null}
    </span>
  );
}
