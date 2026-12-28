export const PlaceholderLine = ({
  className = '',
  ...props
}: React.HTMLAttributes<HTMLElement>) => (
  <div
    // zds-performance-exception: activity-indicator -- Show that content is still loading until it replaces the placeholder.
    className={`animate-shimmer h-2 w-full bg-chalkboard-40 rounded ${className}`}
    {...props}
  ></div>
)
