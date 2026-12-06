import type { SVGProps } from "react"

/** Official Arco artwork shared by the Vue shell and the existing feature views. */
export function WorkbenchIcon({
  name,
  className,
  ...props
}: SVGProps<SVGSVGElement> & { name: string }) {
  return (
    <svg
      {...props}
      aria-hidden="true"
      focusable="false"
      className={["pc-icon", className].filter(Boolean).join(" ")}
    >
      <use href={`#pc-icon-${name}`} />
    </svg>
  )
}
