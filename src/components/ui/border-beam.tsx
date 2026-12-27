import * as React from 'react';

type BorderBeamTrigger = 'hover' | 'press';

interface BorderBeamProps extends React.ComponentProps<'div'> {
  color?: string;
  length?: number;
  thickness?: number;
  speed?: number;
  delay?: number;
  revealOn?: BorderBeamTrigger | BorderBeamTrigger[];
  reveal?: boolean;
  showOnTouch?: boolean;
  pressScale?: boolean;
}

function BorderBeam({
  color = 'var(--primary, var(--azul-eletrico, #4f6bff))',
  length = 10,
  thickness = 1,
  speed = 5,
  delay = 0,
  revealOn,
  reveal,
  showOnTouch = false,
  pressScale = false,
  className,
  style,
  children,
  ...props
}: BorderBeamProps) {
  const triggers = revealOn == null ? [] : Array.isArray(revealOn) ? revealOn : [revealOn];
  const managed = triggers.length > 0 || reveal !== undefined;

  return (
    <div
      data-slot="border-beam"
      data-reveal={managed ? triggers.join(' ') : undefined}
      data-revealed={reveal ? '' : undefined}
      data-show-on-touch={showOnTouch ? '' : undefined}
      data-press-scale={pressScale ? '' : undefined}
      className={`ui-border-beam${className ? ` ${className}` : ''}`}
      style={{ '--border-beam-duration': `${speed}s`, '--border-beam-delay': `${delay}s`, ...style } as React.CSSProperties}
      {...props}
    >
      {children}
      <span
        aria-hidden="true"
        data-slot="border-beam-ring"
        style={{
          background: `conic-gradient(from var(--border-beam-angle), transparent, ${color} ${length}%, transparent calc(${length}% * 1.2))`,
          padding: thickness,
          WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
          WebkitMaskComposite: 'xor',
          mask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
          maskComposite: 'exclude',
        }}
      />
    </div>
  );
}

export { BorderBeam };
export type { BorderBeamProps };
export default BorderBeam;
