import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, createEvent, cleanup, act } from '@testing-library/react';
import { HardwareDeck, SignalFlowGraph } from '../../../src/ui/components/deck';
import { ThemeProvider } from '../../../src/ui/theme';
import { DEFAULT_CHANNEL_STRIP, DEFAULT_EFFECTS_CHAIN } from '../../../src/audio/engine';
import {
  getEffectModuleType,
  isValidEffectInstanceId,
  validateUnstageEffectToLane
} from '../../../src/types/audio';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const mockRect = (top: number, height: number, left = 0, width = 300) => ({
  top,
  bottom: top + height,
  left,
  right: left + width,
  width,
  height,
  x: left,
  y: top,
  toJSON: () => {}
});

const dispatchDragEvent = (
  target: Element,
  type: 'dragover' | 'drop',
  clientY: number,
  dataTransfer: { dropEffect?: string; setData?: ReturnType<typeof vi.fn>; getData?: (fmt: string) => string }
) => {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: 120,
    clientY
  });
  Object.defineProperty(ev, 'dataTransfer', { value: dataTransfer, configurable: true });
  fireEvent(target, ev);
  return ev;
};

const touchPointer = (target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', pointerId: number, clientX: number, clientY: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperties(event, { pointerType: { value: 'touch' }, pointerId: { value: pointerId } });
  fireEvent(target, event);
};

describe('Effect Rack & SignalFlowGraph Drag-and-Drop Reorder and No-Tap-Lift Contracts', () => {
  it('never lifts or triggers drag pre-action when clicking effect card headers, source card headers, or lane containers', () => {
    const originalMaxTouchPoints = navigator.maxTouchPoints;
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 10 });
    const onDragModuleChange = vi.fn();

    try {
      const { container } = render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(HardwareDeck, {
            activeSources: ['oscA', 'ambient'],
            laneAOrder: ['drive', 'filter'],
            laneBOrder: ['delay'],
            onDragModuleChange
          })
        )
      );

      const driveCard = screen.getByTestId('effect-rack-slot-drive');
      const driveHeader = driveCard.querySelector('[draggable="true"]')!;
      const filterCard = screen.getByTestId('effect-rack-slot-filter');
      const filterHeader = filterCard.querySelector('[draggable="true"]')!;
      const oscAHeader = screen.getByText('OSC A Wavetable').closest('[draggable="true"]')!;
      const laneAContainer = container.querySelector('[data-lane-drop-zone="laneA"]')!;

      for (const header of [driveHeader, filterHeader, oscAHeader]) {
        fireEvent.mouseDown(header);
        expect(header.className).not.toContain('cursor-grabbing');
        expect(onDragModuleChange).not.toHaveBeenCalled();
        fireEvent.mouseUp(header);
        fireEvent.click(header);
      }
      fireEvent.click(filterCard);
      fireEvent.click(laneAContainer);

      expect(onDragModuleChange).not.toHaveBeenCalled();
      expect(driveCard.className).not.toContain('opacity-30');
      expect(filterCard.className).not.toContain('border-dashed');
      expect(screen.queryByTestId('drag-insertion-line')).toBeNull();

      for (const header of [driveHeader, oscAHeader]) {
        fireEvent.dragStart(header, { dataTransfer: { setData: vi.fn() } });
        expect(header.classList.contains('cursor-grabbing')).toBe(true);
        fireEvent.dragEnd(header);
        expect(header.classList.contains('cursor-grab')).toBe(true);
      }
    } finally {
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: originalMaxTouchPoints });
    }
  });

  it('prevents dragstart when initiating drag inside header interactive buttons (Power / Soft-Clip)', () => {
    const onDragModuleChange = vi.fn();
    render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['gain', 'filter'],
          laneBOrder: [],
          onDragModuleChange
        })
      )
    );

    const powerBtn = screen.getByRole('button', { name: 'Preamp Gain Bypass' });
    const ev = createEvent.dragStart(powerBtn, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'none' }
    });
    fireEvent(powerBtn, ev);

    expect(ev.defaultPrevented).toBe(true);
    expect(onDragModuleChange).not.toHaveBeenCalled();

    const softClipBtn = screen.getByRole('button', { name: 'Toggle Soft-Clip Protection' });
    const evSoftClip = createEvent.dragStart(softClipBtn, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'none' }
    });
    fireEvent(softClipBtn, evSoftClip);

    expect(evSoftClip.defaultPrevented).toBe(true);
    expect(onDragModuleChange).not.toHaveBeenCalled();
  });

  it('swaps adjacent cards downward even when hovering the top half of the next card', () => {
    const onLaneReorder = vi.fn();
    const onDragModuleChange = vi.fn();

    render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['drive', 'filter'],
          laneBOrder: [],
          onLaneReorder,
          onDragModuleChange
        })
      )
    );

    const driveCard = screen.getByTestId('effect-rack-slot-drive');
    const driveHeader = driveCard.querySelector('[draggable="true"]')!;
    const filterCard = screen.getByTestId('effect-rack-slot-filter');

    fireEvent.dragStart(driveHeader, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'move' }
    });

    vi.spyOn(filterCard, 'getBoundingClientRect').mockReturnValue(mockRect(200, 100));

    // Drag over top half (clientY = 215 < midY = 250) of immediately following neighbor 'filter'
    fireEvent.dragOver(filterCard, {
      clientY: 215,
      dataTransfer: { dropEffect: 'none', setData: vi.fn(), getData: vi.fn() }
    });

    const indicator = screen.getByTestId('drag-insertion-line');
    expect(indicator.textContent).toContain('插入到第 2 位');

    fireEvent.drop(filterCard, {
      clientY: 215,
      dataTransfer: {
        getData: (fmt: string) =>
          fmt === 'application/json'
            ? JSON.stringify({ kind: 'effect', effectId: 'drive', lane: 'laneA', effectName: 'Tape Saturation' })
            : ''
      }
    });

    expect(onLaneReorder).toHaveBeenCalledWith('laneA', ['filter', 'drive']);
  });

  it('swaps adjacent cards upward and honors exact gap insertion when dropped on lane container', () => {
    const onLaneReorder = vi.fn();

    const { container } = render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['gain', 'drive', 'filter'],
          laneBOrder: [],
          onLaneReorder
        })
      )
    );

    const filterHeader = screen.getByTestId('effect-rack-slot-filter').querySelector('[draggable="true"]')!;
    const laneAContainer = container.querySelector('[data-lane-drop-zone="laneA"]')! as HTMLElement;
    const slotGain = container.querySelector('[data-rack-slot-id="gain"]')! as HTMLElement;
    const slotDrive = container.querySelector('[data-rack-slot-id="drive"]')! as HTMLElement;
    const driveCard = screen.getByTestId('effect-rack-slot-drive');
    const slotFilter = container.querySelector('[data-rack-slot-id="filter"]')! as HTMLElement;

    vi.spyOn(slotGain, 'getBoundingClientRect').mockReturnValue(mockRect(100, 90));
    vi.spyOn(slotDrive, 'getBoundingClientRect').mockReturnValue(mockRect(202, 90));
    vi.spyOn(driveCard, 'getBoundingClientRect').mockReturnValue(mockRect(202, 90));
    vi.spyOn(slotFilter, 'getBoundingClientRect').mockReturnValue(mockRect(304, 90));

    fireEvent.dragStart(filterHeader, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'move' }
    });

    // Hover bottom half (clientY = 270 > midY = 247) of immediately preceding neighbor 'drive' -> still swaps upward to index 1
    dispatchDragEvent(driveCard, 'dragover', 270, {
      dropEffect: 'move',
      setData: vi.fn(),
      getData: vi.fn()
    });
    expect(screen.getByTestId('drag-insertion-line').textContent).toContain('插入到第 2 位');

    // Hover the 12px inter-card gap between 'gain' (mid=145) and 'drive' (mid=247) -> index = 1 (第 2 位)
    dispatchDragEvent(laneAContainer, 'dragover', 196, {
      dropEffect: 'move',
      setData: vi.fn(),
      getData: vi.fn()
    });

    const indicator = screen.getByTestId('drag-insertion-line');
    expect(indicator.textContent).toContain('插入到第 2 位');

    // Drop on container gap -> must insert at index 1 (['gain', 'filter', 'drive']), NOT append to end
    dispatchDragEvent(laneAContainer, 'drop', 196, {
      getData: (fmt: string) =>
        fmt === 'application/json'
          ? JSON.stringify({ kind: 'effect', effectId: 'filter', lane: 'laneA', effectName: 'Multimode Filter' })
          : ''
    });

    expect(onLaneReorder).toHaveBeenCalledWith('laneA', ['gain', 'filter', 'drive']);
  });

  it('drops staged module into SignalFlowGraph lane and blocks illegal cross-lane duplicate moves', () => {
    const onUnstageEffect = vi.fn();
    const onMoveEffectBetweenLanes = vi.fn();
    const onLaneReorder = vi.fn();

    render(
      <SignalFlowGraph
        channelStrip={DEFAULT_CHANNEL_STRIP}
        effects={DEFAULT_EFFECTS_CHAIN}
        isPlaying={true}
        isDark={true}
        laneAOrder={['reverb', 'gain']}
        laneBOrder={['reverb_2']}
        onUnstageEffect={onUnstageEffect}
        onMoveEffectBetweenLanes={onMoveEffectBetweenLanes}
        onLaneReorder={onLaneReorder}
      />
    );

    const reverbNodeA = screen.getByText('REVERB').closest('[draggable="true"]')!;
    const reverbNodeB = screen.getByText('REVERB #2').closest('[draggable="true"]')!;

    // Attempt to drag 'reverb' (Lane A) onto Lane B which already has 'reverb_2' (maxInstancesPerLane = 1)
    fireEvent.dragStart(reverbNodeA, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'move' }
    });
    fireEvent.dragOver(reverbNodeB, {
      dataTransfer: { dropEffect: 'move' }
    });
    fireEvent.drop(reverbNodeB, {
      dataTransfer: {
        getData: (fmt: string) =>
          fmt === 'application/json'
            ? JSON.stringify({ kind: 'effect', effectId: 'reverb', lane: 'laneA', effectName: 'Shimmer Reverb' })
            : ''
      }
    });

    expect(onMoveEffectBetweenLanes).not.toHaveBeenCalled();
    expect(onLaneReorder).not.toHaveBeenCalled();

    // Now drop a staged 'delay' module onto LANE B container -> invokes onUnstageEffect
    const laneBDrop = document.querySelector('[data-lane-drop="laneB"]')!;
    fireEvent.drop(laneBDrop, {
      dataTransfer: {
        getData: (fmt: string) =>
          fmt === 'application/json'
            ? JSON.stringify({ kind: 'effect', effectId: 'delay', lane: 'staged', effectName: 'Ping-Pong Delay' })
            : ''
      }
    });

    expect(onUnstageEffect).toHaveBeenCalledWith('delay', 'laneB', expect.any(Number));
  });

  it('clears active drag state cleanly on Escape keydown', () => {
    const onDragModuleChange = vi.fn();
    render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['gain', 'filter'],
          laneBOrder: [],
          onDragModuleChange
        })
      )
    );

    const gainHeader = screen.getByTestId('effect-rack-slot-gain').querySelector('[draggable="true"]')!;
    fireEvent.dragStart(gainHeader, {
      dataTransfer: { setData: vi.fn(), effectAllowed: 'move' }
    });
    expect(onDragModuleChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'effect', effectId: 'gain' })
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDragModuleChange).toHaveBeenLastCalledWith(null);
  });

  it('clears touch drag ghosts, timers, and pending targets on Escape / blur without committing on later pointerup', () => {
    vi.useFakeTimers();
    const originalElementFromPoint = document.elementFromPoint;
    const deleteHudMock = document.createElement('div');
    deleteHudMock.setAttribute('data-hud-drop-bay', 'delete');
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => deleteHudMock
    });

    try {
      const onRemoveEffectFromLane = vi.fn();
      const onLaneReorder = vi.fn();
      const onDragModuleChange = vi.fn();

      render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(HardwareDeck, {
            laneAOrder: ['gain', 'filter'],
            laneBOrder: [],
            onRemoveEffectFromLane,
            onLaneReorder,
            onDragModuleChange
          })
        )
      );

      const gainHeader = screen.getByTestId('effect-rack-slot-gain').querySelector('[draggable="true"]')!;
      const getFixedGhosts = () =>
        Array.from(document.body.children).filter(el => (el as HTMLElement).style.position === 'fixed');
      touchPointer(gainHeader, 'pointerdown', 11, 100, 200);
      act(() => { vi.advanceTimersByTime(260); });
      touchPointer(gainHeader, 'pointermove', 11, 101, 202);
      expect(fireEvent.dragStart(gainHeader)).toBe(false);
      expect(onDragModuleChange).not.toHaveBeenCalled();
      expect(getFixedGhosts()).toHaveLength(0);

      touchPointer(gainHeader, 'pointermove', 11, 100, 230);
      expect(getFixedGhosts().length).toBe(1);
      expect(gainHeader.classList.contains('cursor-grabbing')).toBe(true);

      act(() => {
        fireEvent.blur(window);
      });
      expect(getFixedGhosts().length).toBe(0);
      expect(onDragModuleChange).toHaveBeenLastCalledWith(null);

      touchPointer(gainHeader, 'pointerup', 11, 100, 230);

      expect(onRemoveEffectFromLane).not.toHaveBeenCalled();
      expect(onLaneReorder).not.toHaveBeenCalled();

      cleanup();

      // SignalFlowGraph: Escape during 280ms long-press window must cancel timer & prevent late ghost spawn
      const { container } = render(
        <SignalFlowGraph
          channelStrip={DEFAULT_CHANNEL_STRIP}
          effects={{ ...DEFAULT_EFFECTS_CHAIN, laneAOrder: ['filter', 'gain'], laneBOrder: [] } as any}
          laneAOrder={['filter', 'gain']}
          laneBOrder={[]}
          onLaneReorder={onLaneReorder}
        />
      );

      const filterNode = container.querySelector('[data-effect-id="filter"]') as HTMLElement;
      touchPointer(filterNode, 'pointerdown', 22, 40, 40);

      act(() => {
        vi.advanceTimersByTime(100);
        fireEvent.keyDown(window, { key: 'Escape' });
        vi.advanceTimersByTime(300);
      });

      const sgGhostsAfterEsc = Array.from(document.body.querySelectorAll('[data-effect-id="filter"]')).filter(
        el => (el as HTMLElement).style.position === 'fixed'
      );
      expect(sgGhostsAfterEsc.length).toBe(0);

      // Holding or jittering in place must not lift the node.
      touchPointer(filterNode, 'pointerdown', 23, 40, 40);
      act(() => { vi.advanceTimersByTime(300); });
      touchPointer(filterNode, 'pointermove', 23, 41, 42);
      expect(fireEvent.dragStart(filterNode)).toBe(false);
      expect(filterNode.className).not.toContain('cursor-grabbing');
      expect(getFixedGhosts()).toHaveLength(0);

      // Moving after the hold starts a drag and blur removes its preview.
      touchPointer(filterNode, 'pointermove', 23, 60, 40);
      expect(filterNode.classList.contains('cursor-grabbing')).toBe(true);
      expect(
        Array.from(document.body.querySelectorAll('[data-effect-id="filter"]')).filter(
          el => (el as HTMLElement).style.position === 'fixed'
        ).length
      ).toBe(1);

      act(() => {
        fireEvent.blur(window);
      });
      expect(
        Array.from(document.body.querySelectorAll('[data-effect-id="filter"]')).filter(
          el => (el as HTMLElement).style.position === 'fixed'
        ).length
      ).toBe(0);
    } finally {
      vi.useRealTimers();
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: originalElementFromPoint
      });
    }
  });

  it('blocks unstaging a staged module when target lane already reaches maxInstancesPerLane', () => {
    const onUnstageEffect = vi.fn();

    const { container } = render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['reverb_2', 'gain'],
          laneBOrder: [],
          stagedEffectIds: ['reverb'],
          onUnstageEffect
        })
      )
    );

    const stagedReverbPayload = (fmt: string) =>
      fmt === 'application/json'
        ? JSON.stringify({ kind: 'effect', effectId: 'reverb', lane: 'staged', effectName: 'Shimmer Reverb' })
        : '';

    const laneAContainer = container.querySelector('[data-lane-drop-zone="laneA"]')!;
    dispatchDragEvent(laneAContainer, 'drop', 400, { getData: stagedReverbPayload });
    const gainCard = screen.getByTestId('effect-rack-slot-gain');
    dispatchDragEvent(gainCard, 'drop', 250, { getData: stagedReverbPayload });

    expect(onUnstageEffect).not.toHaveBeenCalled();

    cleanup();

    render(
      <SignalFlowGraph
        channelStrip={DEFAULT_CHANNEL_STRIP}
        effects={DEFAULT_EFFECTS_CHAIN}
        isPlaying={true}
        isDark={true}
        laneAOrder={['reverb_2', 'gain']}
        laneBOrder={[]}
        onUnstageEffect={onUnstageEffect}
      />
    );

    const laneADrop = document.querySelector('[data-lane-drop="laneA"]')!;
    fireEvent.drop(laneADrop, { dataTransfer: { getData: stagedReverbPayload } });
    expect(onUnstageEffect).not.toHaveBeenCalled();

    const laneBDrop = document.querySelector('[data-lane-drop="laneB"]')!;
    fireEvent.drop(laneBDrop, { dataTransfer: { getData: stagedReverbPayload } });
    expect(onUnstageEffect).toHaveBeenCalledWith('reverb', 'laneB', expect.any(Number));
  });

  it('rejects prototype-chain keys and unknown or mismatched effect payloads safely', () => {
    expect(getEffectModuleType('constructor')).toBe('gain');
    expect(getEffectModuleType('__proto__')).toBe('gain');
    expect(isValidEffectInstanceId('constructor')).toBe(false);
    expect(isValidEffectInstanceId('toString')).toBe(false);
    expect(isValidEffectInstanceId('bogus')).toBe(false);
    expect(isValidEffectInstanceId('reverb_0')).toBe(false);
    expect(isValidEffectInstanceId('reverb_2')).toBe(true);
    expect(validateUnstageEffectToLane('constructor', 'laneA', [], []).allowed).toBe(false);

    const onUnstageEffect = vi.fn();
    const onLaneReorder = vi.fn();
    const onMoveEffectBetweenLanes = vi.fn();

    const { container } = render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(HardwareDeck, {
          laneAOrder: ['gain', 'filter'],
          laneBOrder: [],
          stagedEffectIds: [],
          onUnstageEffect,
          onLaneReorder,
          onMoveEffectBetweenLanes
        })
      )
    );

    const laneAContainer = container.querySelector('[data-lane-drop-zone="laneA"]')!;
    for (const badPayload of [
      JSON.stringify({ kind: 'effect', effectId: 'constructor', lane: 'staged', effectName: 'x' }),
      JSON.stringify({ kind: 'effect', effectId: 'bogus', lane: 'laneA', effectName: 'x' }),
      JSON.stringify(['unexpected-array'])
    ]) {
      dispatchDragEvent(laneAContainer, 'drop', 180, {
        getData: (fmt: string) => (fmt === 'application/json' ? badPayload : '')
      });
    }

    expect(onUnstageEffect).not.toHaveBeenCalled();
    expect(onLaneReorder).not.toHaveBeenCalled();
    expect(onMoveEffectBetweenLanes).not.toHaveBeenCalled();

    cleanup();

    render(
      <SignalFlowGraph
        channelStrip={DEFAULT_CHANNEL_STRIP}
        effects={DEFAULT_EFFECTS_CHAIN}
        laneAOrder={['gain', 'filter']}
        laneBOrder={[]}
        onUnstageEffect={onUnstageEffect}
        onLaneReorder={onLaneReorder}
        onMoveEffectBetweenLanes={onMoveEffectBetweenLanes}
      />
    );

    const sgLaneADrop = document.querySelector('[data-lane-drop="laneA"]')!;
    for (const badPayload of [
      JSON.stringify({ kind: 'effect', effectId: 'constructor', lane: 'staged', effectName: 'x' }),
      JSON.stringify({ kind: 'effect', effectId: 'bogus', lane: 'laneA', effectName: 'x' })
    ]) {
      fireEvent.drop(sgLaneADrop, {
        dataTransfer: { getData: (fmt: string) => (fmt === 'application/json' ? badPayload : '') }
      });
    }

    expect(onUnstageEffect).not.toHaveBeenCalled();
    expect(onLaneReorder).not.toHaveBeenCalled();
    expect(onMoveEffectBetweenLanes).not.toHaveBeenCalled();
  });
});
