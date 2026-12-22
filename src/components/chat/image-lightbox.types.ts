/** Props for {@link ImageLightbox}. */
export interface ImageLightboxProps {
  /** Image source URL or data URL to preview. */
  src: string;
  /** Accessible caption and fallback download filename for the image. */
  alt?: string;
  /** Whether the preview dialog is open. */
  open: boolean;
  /** Callback fired when the dialog open state changes. */
  onOpenChange: (open: boolean) => void;
}
