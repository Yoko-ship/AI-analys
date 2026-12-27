import { useEffect, useRef } from 'react';
import { still } from '../../shared/motion/arrival.js';

const SMALLER = .06;

/**
 * The steps as a stack (В.3). The pinning is CSS; here a step grows smaller, down to 94%,
 * as the next one slides over it. It follows the scroll, so it has no time of its own.
 */
export function useStepStack() {
  const list = useRef(null);
  useEffect(() => {
    const steps = [...list.current.children];
    const wide = window.matchMedia('(min-width: 901px)');
    let frame = 0;
    const draw = () => {
      frame = 0;
      const tops = steps.map(step => step.getBoundingClientRect().top);
      const height = steps[0].offsetHeight;
      steps.forEach((step, i) => {
        const covered = !wide.matches || still() || i === steps.length - 1 ? 0 : 1 - Math.min(1, Math.max(0, (tops[i + 1] - tops[i]) / height));
        const scale = covered > 0 ? (1 - SMALLER * covered).toFixed(4) : '';
        if (step.style.scale !== scale) step.style.scale = scale;
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); };
  }, []);
  return list;
}
