import React, { Fragment } from 'react';
import { Dialog, Transition } from '@headlessui/react';
import { XMarkIcon } from '@heroicons/react/24/outline';

// The shared dialog: the page behind blurs, the panel springs in from slightly smaller (and eases out the same way).
const Modal = ({ isOpen, onClose, title, children, size = 'md' }) => {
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
          enterFrom="opacity-0 backdrop-blur-none"
          enterTo="opacity-100 backdrop-blur-md"
          leave="ease-in duration-200"
          leaveFrom="opacity-100 backdrop-blur-md"
          leaveTo="opacity-0 backdrop-blur-none"
        >
          <div className="fixed inset-0 bg-slate-900/20 backdrop-blur-md dark:bg-black/50" />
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
              <Dialog.Panel className={`w-full ${sizes[size]} transform overflow-hidden rounded-[28px] border border-white/80 bg-[#f3f5f9]/95 p-6 text-left align-middle shadow-lift backdrop-blur-xl transition-all dark:border-white/[0.08] dark:bg-[#15171d]/95`}>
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
