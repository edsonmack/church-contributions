import { forwardRef } from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

// shadcn/ui button, using the app's own colours.
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-3 focus-visible:outline-focus focus-visible:outline-offset-2',
  {
    variants: {
      variant: {
        default: 'bg-ink text-on-ink hover:opacity-90',
        outline: 'border border-rule bg-transparent text-ink hover:bg-rule-soft',
        ghost: 'bg-transparent text-ink hover:bg-rule-soft',
        link: 'bg-transparent text-ink underline underline-offset-4',
      },
      size: {
        default: 'h-11 px-4 text-base',
        sm: 'h-9 px-3 text-sm',
        lg: 'h-12 px-5 text-base',
        icon: 'h-9 w-9 rounded-full text-xl leading-none',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

const Button = forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : 'button';
  return <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
});
Button.displayName = 'Button';

export { Button, buttonVariants };
