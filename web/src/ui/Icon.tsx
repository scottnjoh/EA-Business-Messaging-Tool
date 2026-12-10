import { ICON_PATHS, type IconName } from './iconPaths';

/** The design's line icons (class "i"). Decorative by default; pass `label` when the icon stands alone. */
export function Icon({ name, size, label }: { name: IconName; size?: number; label?: string }) {
  return (
    <svg
      className="i"
      viewBox="0 0 24 24"
      style={size ? { width: size, height: size } : undefined}
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      // Paths are static strings copied from the design file, never user input.
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}
