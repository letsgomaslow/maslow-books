import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary`: navy action (one per view); `secondary`: outlined; `ghost`: text only. */
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  /** Decorative leading icon; the button's text remains its label. */
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = "secondary", size = "md", icon, className, children, type, ...rest }: ButtonProps) {
  const classes = ["mb-button", `mb-button--${variant}`, size === "md" ? "" : `mb-button--${size}`, className ?? ""];
  return (
    <button type={type ?? "button"} className={classes.filter(Boolean).join(" ")} {...rest}>
      {icon ? (
        <span className="mb-button__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}
