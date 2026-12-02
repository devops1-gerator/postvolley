import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "../../lib/utils"

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-full border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        stage0:
          "border-transparent bg-[var(--app-color-gray-500)] text-white \
   [a&]:hover:bg-[var(--app-color-gray-500)]",
        stage1:
          "border-transparent bg-[var(--app-color-warning-500)] text-white \
   [a&]:hover:bg-[var(--app-color-warning-500)]",
        stage2:
          "border-transparent bg-[var(--app-color-pink-400)] text-white \
   [a&]:hover:bg-[var(--app-color-pink-400)]",
        stage3:
          "border-transparent bg-[var(--app-color-error-300)] text-white \
   [a&]:hover:bg-[var(--app-color-error-300)]",
        stage4:
          "border-transparent bg-[var(--app-color-cyan-400)] text-white \
   [a&]:hover:bg-[var(--app-color-cyan-400)]",
        stage5:
          "border-transparent bg-[var(--app-color-success-400)] text-white \
   [a&]:hover:bg-[var(--app-color-success-400)]",
        stage6:
          "border-transparent bg-[var(--app-color-error-400)] text-white \
   [a&]:hover:bg-[var(--app-color-error-400)]",
        stage:
          "border-transparent bg-[var(--app-color-primary)] text-white \
   [a&]:hover:bg-[var(--app-color-primary)]",

      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span"

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
