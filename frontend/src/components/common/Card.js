import React from 'react';

// Rounded glass surfaces (see .glass in index.css)
export const Card = ({ children, className = '' }) => (
  <div className={`glass rounded-3xl transition-shadow duration-300 ${className}`}>
    {children}
  </div>
);

export const CardHeader = ({ children, className = '', action }) => (
  <div className={`px-6 pt-5 pb-3 flex items-center justify-between gap-3 ${className}`}>
    <div className="min-w-0 flex-1">{children}</div>
    {action && <div className="flex-shrink-0">{action}</div>}
  </div>
);

export const CardBody = ({ children, className = '' }) => (
  <div className={`px-6 pb-6 pt-2 ${className}`}>{children}</div>
);

export const CardFooter = ({ children, className = '' }) => (
  <div className={`px-6 py-4 border-t border-ink-line/60 dark:border-white/[0.06] ${className}`}>
    {children}
  </div>
);

export const StatCard = ({ title, value, icon: Icon, change, changeType = 'neutral', className = '' }) => (
  <Card className={className}>
    <CardBody className="!pt-6">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-ink dark:text-white">{value}</p>
          {change && (
            <p className={`mt-1 text-sm ${changeType === 'positive' ? 'text-emerald-600' : changeType === 'negative' ? 'text-red-600' : 'text-slate-500'}`}>
              {change}
            </p>
          )}
        </div>
        {Icon && (
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/70 bg-white/70 dark:border-white/[0.08] dark:bg-white/[0.06]">
            <Icon className="h-5 w-5 text-ink dark:text-white" />
          </div>
        )}
      </div>
    </CardBody>
  </Card>
);
