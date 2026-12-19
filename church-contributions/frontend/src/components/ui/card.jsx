import { cn } from '@/lib/utils';

// shadcn/ui card, using the app's own colours.
export function Card({ className, ...props }) {
  return (
    <section
      className={cn('rounded-2xl border border-rule-soft bg-paper p-4 text-fg shadow-sm sm:p-5', className)}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }) {
  return <div className={cn('flex flex-wrap items-center justify-between gap-3', className)} {...props} />;
}

export function CardTitle({ className, as: Tag = 'h2', ...props }) {
  return <Tag className={cn('m-0 text-xl font-bold leading-tight text-ink', className)} {...props} />;
}

export function CardContent({ className, ...props }) {
  return <div className={cn('mt-3', className)} {...props} />;
}
