import React, { Fragment } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';

// The shared dialog: the page behind blurs, the panel springs in from slightly smaller (and eases out the same way).
// `clear` gives the see-through panel of the Leads filter popover: no veil over the page, the panel does the blurring.
const Modal = ({ isOpen, onClose, title, children, size = 'md', clear = false }) => {
  const sizes = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    full: 'max-w-7xl'
  };

  return (
    <Transition appear show={isOpen} as={Fragment}>
      <Dialog as="div" className="relative z-50" onClose={onClose}>
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-300"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-200"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className={`fixed inset-0 ${clear ? '' : 'bg-slate-900/10 dark:bg-black/20'}`} />
        </Transition.Child>

        <div className="fixed inset-0 overflow-y-auto">
          <div className="flex min-h-full items-center justify-center p-4 text-center">
            <Transition.Child
              as={Fragment}
              enter="ease-[cubic-bezier(0.2,0.8,0.2,1)] duration-[420ms]"
              enterFrom="opacity-0 scale-90 translate-y-4"
              enterTo="opacity-100 scale-100 translate-y-0"
              leave="ease-in duration-200"
              leaveFrom="opacity-100 scale-100 translate-y-0"
              leaveTo="opacity-0 scale-95 translate-y-2"
            >
              <Dialog.Panel className={`w-full ${sizes[size]} transform overflow-hidden p-6 text-left align-middle transition-all ${clear
                ? 'relative rounded-lg border border-black/15 shadow-xl before:absolute before:inset-0 before:-z-10 before:rounded-lg before:bg-white/70 before:backdrop-blur-xl dark:border-white/20 dark:before:bg-black/60'
                : 'rounded-[28px] border border-white/60 bg-white/55 shadow-lift backdrop-blur-xl backdrop-saturate-150 dark:border-white/25 dark:bg-white/[0.10]'}`}>
                <div className="mb-5 flex items-center justify-between gap-4 border-b border-ink-line/70 pb-4 dark:border-white/[0.06]">
                  <Dialog.Title as="h3" className="text-lg font-semibold tracking-tight text-ink dark:text-white">
                    {title}
                  </Dialog.Title>
                  <button type="button" onClick={onClose} className="icon-btn !h-9 !w-9 flex-shrink-0" aria-label="Close">
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>
                {children}
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </div>
      </Dialog>
    </Transition>
  );
};

export default Modal;
