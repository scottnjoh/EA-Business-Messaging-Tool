/** Same test as the CSS phone layout: narrow screens, and phones turned sideways. */
export const PHONE_LAYOUT_QUERY = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';
export const isPhoneLayout = () => window.matchMedia?.(PHONE_LAYOUT_QUERY).matches ?? window.innerWidth <= 760;
