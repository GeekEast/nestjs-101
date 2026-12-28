import * as Modal from '@radix-ui/react-dialog';
import type { ReactElement, ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './controls.js';

type DialogProps = {
  presentation?: 'panel' | 'full';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger: ReactElement;
  title: string;
  description: string;
  children: ReactNode;
} & (
  | { confirm?: never; cancel?: never; destructive?: never; onConfirm?: never }
  | {
      confirm: string;
      cancel: string;
      destructive?: boolean;
      onConfirm: () => void;
    }
);

export function Dialog({
  presentation,
  open,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  confirm,
  cancel,
  destructive,
  onConfirm,
}: DialogProps) {
  return (
    <Modal.Root open={open} onOpenChange={onOpenChange}>
      <Modal.Trigger asChild>{trigger}</Modal.Trigger>
      <Modal.Portal>
        <Modal.Overlay className="fixed inset-0 z-40 bg-ink/50" />
        <Modal.Content
          className={
            presentation
              ? 'fixed inset-y-0 right-0 z-50 w-full overflow-auto bg-surface p-5 shadow-panel ' +
                (presentation === 'panel'
                  ? 'max-w-[39rem]'
                  : 'sm:px-[max(2rem,calc((100vw-68rem)/2))]')
              : 'fixed left-1/2 z-50 grid max-h-[90dvh] w-[min(92vw,28rem)] -translate-x-1/2 gap-5 overflow-auto rounded-panel bg-surface p-6 shadow-panel ' +
                (onConfirm ? 'top-1/2 -translate-y-1/2' : 'top-[5dvh] content-start')
          }
        >
          <Modal.Title className="cf-heading pr-10">{title}</Modal.Title>
          <Modal.Close asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close"
              className="absolute top-3 right-3"
            >
              <X aria-hidden size={20} />
            </Button>
          </Modal.Close>
          <Modal.Description className="text-sm text-muted">{description}</Modal.Description>
          {children}
          {onConfirm && (
            <div className="grid gap-2">
              <Modal.Close asChild>
                <Button variant={destructive ? 'danger' : 'primary'} onClick={onConfirm}>
                  {confirm}
                </Button>
              </Modal.Close>
              <Modal.Close asChild>
                <Button variant="secondary">{cancel}</Button>
              </Modal.Close>
            </div>
          )}
        </Modal.Content>
      </Modal.Portal>
    </Modal.Root>
  );
}
