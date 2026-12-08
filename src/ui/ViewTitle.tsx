/**
 * The title of a view, for screen readers: the design shows none, because the bottom bar
 * names the view. The shell moves the focus here when the view changes.
 */
export function ViewTitle({ children }: { children: string }) {
  return (
    <h1 className="visually-hidden" tabIndex={-1}>
      {children}
    </h1>
  );
}
