import type { FC } from 'react'

export interface OverlayIconProps {
  size?: number
  className?: string
}

const common = (
  size: number,
  className?: string
): { width: number; height: number; className?: string; 'aria-hidden': true } => ({
  width: size,
  height: size,
  className,
  'aria-hidden': true as const
})

export const IconCheck: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M13.3337 4L6.00033 11.3333L2.66699 8"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconSquareFilled: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 12 12">
    <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
  </svg>
)

export const IconSquareOutline: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M11.8889 3H4.11111C3.49746 3 3 3.49746 3 4.11111V11.8889C3 12.5025 3.49746 13 4.11111 13H11.8889C12.5025 13 13 12.5025 13 11.8889V4.11111C13 3.49746 12.5025 3 11.8889 3Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconPencilSparkles: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M6.66667 2H5.33333"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M10.5 4L12 5.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M13.3333 10V12.6667"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M13.5362 4.86235C13.8397 4.54137 14.006 4.1147 13.9998 3.67302C13.9937 3.23135 13.8155 2.80949 13.5032 2.4971C13.1909 2.18472 12.7691 2.00645 12.3274 2.00017C11.8858 1.99389 11.459 2.16011 11.138 2.46349L3.10822 10.4952C2.96853 10.6345 2.86522 10.806 2.80739 10.9946L2.0126 13.613C1.99705 13.6651 1.99587 13.7203 2.0092 13.773C2.02252 13.8256 2.04985 13.8737 2.08828 13.9121C2.12671 13.9504 2.17482 13.9777 2.22748 13.9909C2.28015 14.0042 2.33542 14.0029 2.38743 13.9873L5.00646 13.1931C5.19489 13.1358 5.36636 13.0331 5.50584 12.894L13.5362 4.86235Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M14.6667 11.3333H12"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2.66667 3.33333V6"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M4 4.66667H1.33333"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M6 1.33333V2.66667"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconPalette: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <g transform="translate(1.375 1.375)">
      <path
        d="M6.625 12.625C5.0337 12.625 3.50758 11.9929 2.38236 10.8676C1.25714 9.74242 0.625 8.2163 0.625 6.625C0.625 5.0337 1.25714 3.50758 2.38236 2.38236C3.50758 1.25714 5.0337 0.625 6.625 0.625C8.2163 0.625 9.74242 1.19393 10.8676 2.20662C11.9929 3.21932 12.625 4.59283 12.625 6.025C12.625 6.82065 12.3089 7.58371 11.7463 8.14632C11.1837 8.70893 10.4206 9.025 9.625 9.025H8.275C8.08 9.025 7.88886 9.0793 7.72298 9.18182C7.55711 9.28433 7.42306 9.43102 7.33585 9.60543C7.24865 9.77984 7.21173 9.97509 7.22924 10.1693C7.24676 10.3635 7.318 10.549 7.435 10.705L7.615 10.945C7.732 11.101 7.80325 11.2865 7.82076 11.4807C7.83827 11.6749 7.80135 11.8702 7.71415 12.0446C7.62694 12.219 7.49289 12.3657 7.32702 12.4682C7.16114 12.5707 6.97 12.625 6.775 12.625H6.625Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7.52559 3.25817C7.69127 3.25817 7.82559 3.12386 7.82559 2.95817C7.82559 2.79249 7.69127 2.65817 7.52559 2.65817C7.3599 2.65817 7.22559 2.79249 7.22559 2.95817C7.22559 3.12386 7.3599 3.25817 7.52559 3.25817Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.925 5.92467C10.0907 5.92467 10.225 5.79036 10.225 5.62467C10.225 5.45899 10.0907 5.32467 9.925 5.32467C9.75931 5.32467 9.625 5.45899 9.625 5.62467C9.625 5.79036 9.75931 5.92467 9.925 5.92467Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.32529 7.25817C3.49098 7.25817 3.62529 7.12386 3.62529 6.95817C3.62529 6.79249 3.49098 6.65817 3.32529 6.65817C3.15961 6.65817 3.02529 6.79249 3.02529 6.95817C3.02529 7.12386 3.15961 7.25817 3.32529 7.25817Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M4.525 3.92467C4.69069 3.92467 4.825 3.79036 4.825 3.62467C4.825 3.45899 4.69069 3.32467 4.525 3.32467C4.35931 3.32467 4.225 3.45899 4.225 3.62467C4.225 3.79036 4.35931 3.92467 4.525 3.92467Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  </svg>
)

export const IconHistoryClock: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M2 8C2 9.18669 2.35189 10.3467 3.01118 11.3334C3.67047 12.3201 4.60754 13.0892 5.7039 13.5433C6.80026 13.9974 8.00666 14.1162 9.17054 13.8847C10.3344 13.6532 11.4035 13.0818 12.2426 12.2426C13.0818 11.4035 13.6532 10.3344 13.8847 9.17054C14.1162 8.00666 13.9974 6.80026 13.5433 5.7039C13.0892 4.60754 12.3201 3.67047 11.3334 3.01118C10.3467 2.35189 9.18669 2 8 2C6.32263 2.00631 4.71265 2.66082 3.50667 3.82667L2 5.33333"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2 2V5.33333H5.33333"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M8 4.66667V8L10.6667 9.33333"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconCollapseDisplay: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M10.0002 8.00018L15.0002 8.0003"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M12.8281 10.8282L9.9997 7.99981L12.8281 5.17139"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M1.00298 7.9975L5.5 8.00037"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M3.32812 5.17188L6.15655 8.0003L3.32812 10.8287"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconExpandDisplay: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M14.5 8.00019L9.5 8.00031"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M12.2 10.5L15 7.99981L12.2 5.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M3.79998 10.5L1 7.99981L3.79998 5.5"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M2.00298 7.9975L6.5 8.00037"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconX: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M12 4L4 12"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M4 4L12 12"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconEllipsisVertical: FC<OverlayIconProps> = ({ size = 16, className }) => (
  <svg {...common(size, className)} viewBox="0 0 16 16" fill="none">
    <path
      d="M8 8.66667C8.36819 8.66667 8.66667 8.36819 8.66667 8C8.66667 7.63181 8.36819 7.33333 8 7.33333C7.63181 7.33333 7.33333 7.63181 7.33333 8C7.33333 8.36819 7.63181 8.66667 8 8.66667Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M8 4C8.36819 4 8.66667 3.70152 8.66667 3.33333C8.66667 2.96514 8.36819 2.66667 8 2.66667C7.63181 2.66667 7.33333 2.96514 7.33333 3.33333C7.33333 3.70152 7.63181 4 8 4Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M8 13.3333C8.36819 13.3333 8.66667 13.0349 8.66667 12.6667C8.66667 12.2985 8.36819 12 8 12C7.63181 12 7.33333 12.2985 7.33333 12.6667C7.33333 13.0349 7.63181 13.3333 8 13.3333Z"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)

export const IconChevronDown: FC<OverlayIconProps> = ({ size = 10, className }) => (
  <svg {...common(size, className)} viewBox="0 0 10 10" fill="none">
    <path
      d="M2.5 3.75L5 6.25L7.5 3.75"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    />
  </svg>
)
