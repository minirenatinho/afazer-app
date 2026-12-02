import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  GestureResponderEvent,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleProp,
  View,
  ViewStyle,
} from 'react-native';

// Drag-and-drop reordering built on the responder system + Animated, so it works on
// web and native without extra native dependencies.
//
// - Mouse (web): press on an item and move it a few pixels to start dragging.
//   A click without movement still reaches the item's own buttons.
// - Touch: press and hold an item (LONG_PRESS_MS) until it lifts, then drag.
//   Moving before that is treated as a normal scroll.
//
// Rows must be stacked with no gap between them (margins inside a row are
// fine): positions are derived from the row heights.

const IS_WEB = Platform.OS === 'web';
const LONG_PRESS_MS = 300;
const MOUSE_DRAG_THRESHOLD = 6;
const TOUCH_SLOP = 8;
const SHIFT_DURATION = 150;
const SETTLE_DURATION = 120;
const AUTO_SCROLL_EDGE = 70;
const AUTO_SCROLL_MAX_SPEED = 900; // px per second, with the pointer at the very edge

// On web, Pressable fires onPress from the DOM `click` event, which the
// browser still dispatches after a drag released over the same element. Eat
// that one click so dropping an item doesn't also toggle or edit it. The click
// follows mouseup in the same task, so the listener is gone by the next one.
const suppressNextClick = () => {
  if (typeof window === 'undefined') return;
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
};

/** Lets a ReorderableList auto-scroll its ScrollView and lock scrolling while dragging. */
export type ReorderScrollAdapter = {
  getOffset: () => number;
  getMaxOffset: () => number;
  scrollTo: (y: number) => void;
  measureViewport: (callback: (top: number, height: number) => void) => void;
  setDragging: (dragging: boolean) => void;
};

type ScrollNode = {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
  // On web the ScrollView ref is the scrolling DOM element.
  scrollHeight?: number;
  clientHeight?: number;
};

/** Props to spread on the ScrollView that contains one or more ReorderableLists. */
export function useReorderScroll() {
  const ref = useRef<ScrollView>(null);
  const offset = useRef(0);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);
  const [dragging, setDragging] = useState(false);

  const scrollAdapter = useMemo<ReorderScrollAdapter>(() => ({
    getOffset: () => offset.current,
    getMaxOffset: () => {
      // On web, content can overflow the content container (e.g. columns with
      // height: 100%), so onContentSizeChange under-reports; ask the DOM.
      const node = ref.current as unknown as ScrollNode | null;
      if (IS_WEB && node?.scrollHeight != null && node.clientHeight != null) {
        return Math.max(0, node.scrollHeight - node.clientHeight);
      }
      return Math.max(0, contentHeight.current - viewportHeight.current);
    },
    scrollTo: (y: number) => {
      offset.current = y;
      ref.current?.scrollTo({ y, animated: false });
    },
    measureViewport: callback => {
      (ref.current as unknown as ScrollNode | null)?.measureInWindow?.((_x, y, _w, h) => callback(y, h));
    },
    setDragging,
  }), []);

  const scrollProps = {
    ref,
    scrollEventThrottle: 16,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
    onLayout: (e: LayoutChangeEvent) => {
      viewportHeight.current = e.nativeEvent.layout.height;
    },
    onContentSizeChange: (_width: number, height: number) => {
      contentHeight.current = height;
    },
    // A native scroll view would fight the drag gesture. On web the mouse
    // can't drag-scroll, and hiding the scrollbar would reflow the list.
    scrollEnabled: IS_WEB || !dragging,
  };

  return { scrollAdapter, scrollProps };
}

type ReorderableListProps<T> = {
  data: T[];
  keyExtractor: (item: T) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  /** Called with indexes into `data` once an item is dropped in a new place. */
  onReorder: (from: number, to: number) => void;
  /** Items can only move among neighbours of the same group. Groups must be contiguous in `data`. */
  getGroup?: (item: T) => string | number;
  isDragDisabled?: (item: T) => boolean;
  scrollAdapter?: ReorderScrollAdapter;
  style?: StyleProp<ViewStyle>;
};

type DragState = {
  key: string;
  keys: string[];
  tops: number[];
  heights: number[];
  from: number;
  to: number;
  min: number;
  max: number;
  startScroll: number;
  dy: number;
  pointerY: number | null;
  viewport: { top: number; height: number } | null;
  granted: boolean;
  settling: boolean;
};

type Point = { x: number; y: number };

// Pointer position from the event itself. (PanResponder's gesture state is
// avoided on purpose: it drops move events that share a timestamp.)
const pagePoint = (e: GestureResponderEvent): Point => ({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY });

type Controller = {
  pointerDown: (pointerType: string) => void;
  pressStart: (point: Point) => void;
  rowPressStart: (key: string) => void;
  shouldCaptureMove: (point: Point) => boolean;
  grant: () => void;
  reject: () => void;
  move: (point: Point) => void;
  release: () => void;
  terminate: () => void;
  touchEnd: () => void;
  setHeight: (key: string, height: number) => void;
};

export function ReorderableList<T>({
  data,
  keyExtractor,
  renderItem,
  onReorder,
  getGroup,
  isDragDisabled,
  scrollAdapter,
  style,
}: ReorderableListProps<T>) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const dragY = useRef(new Animated.Value(0)).current;
  const heights = useRef(new Map<string, number>());
  const shifts = useRef(new Map<string, Animated.Value>());
  const shiftTargets = useRef(new Map<string, number>());
  const drag = useRef<DragState | null>(null);
  const pendingReset = useRef(false);
  const resetFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPress = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const pressedKey = useRef<string | null>(null);
  const pressPoint = useRef<Point>({ x: 0, y: 0 });
  const pointerType = useRef('mouse');
  const frame = useRef<number | null>(null);
  const lastTick = useRef<number | null>(null);

  // Gesture handlers are created once; they read the latest props from here.
  const latest = useRef({ data, keyExtractor, onReorder, getGroup, isDragDisabled, scrollAdapter });
  latest.current = { data, keyExtractor, onReorder, getGroup, isDragDisabled, scrollAdapter };

  const orderSignature = data.map(keyExtractor).join('|');

  const getShift = (key: string) => {
    let value = shifts.current.get(key);
    if (!value) {
      value = new Animated.Value(0);
      shifts.current.set(key, value);
    }
    return value;
  };

  const controller = useRef<Controller>(null as unknown as Controller);

  const stopAutoScroll = () => {
    if (frame.current != null) cancelAnimationFrame(frame.current);
    frame.current = null;
    lastTick.current = null;
  };

  const cancelLongPress = () => {
    if (longPress.current) clearTimeout(longPress.current.timer);
    longPress.current = null;
  };

  const resetDrag = () => {
    pendingReset.current = false;
    if (resetFallback.current) clearTimeout(resetFallback.current);
    resetFallback.current = null;
    stopAutoScroll();
    cancelLongPress();
    drag.current = null;
    dragY.stopAnimation();
    dragY.setValue(0);
    shifts.current.forEach(value => {
      value.stopAnimation();
      value.setValue(0);
    });
    shiftTargets.current.clear();
    setActiveKey(null);
    latest.current.scrollAdapter?.setDragging(false);
  };

  const applyShifts = (d: DragState) => {
    d.keys.forEach((key, i) => {
      if (key === d.key) return;
      let target = 0;
      if (d.from < d.to && i > d.from && i <= d.to) target = -d.heights[d.from];
      else if (d.to < d.from && i >= d.to && i < d.from) target = d.heights[d.from];
      if ((shiftTargets.current.get(key) ?? 0) !== target) {
        shiftTargets.current.set(key, target);
        Animated.timing(getShift(key), {
          toValue: target,
          duration: SHIFT_DURATION,
          useNativeDriver: false,
        }).start();
      }
    });
  };

  const updatePosition = () => {
    const d = drag.current;
    if (!d || d.settling) return;
    const scroll = latest.current.scrollAdapter;
    const offset = d.dy + (scroll ? scroll.getOffset() - d.startScroll : 0);
    dragY.setValue(offset);

    const center = d.tops[d.from] + d.heights[d.from] / 2 + offset;
    const centerOf = (i: number) => d.tops[i] + d.heights[i] / 2;
    let to = d.from;
    for (let i = d.from + 1; i <= d.max && center > centerOf(i); i++) to = i;
    if (to === d.from) {
      for (let i = d.from - 1; i >= d.min && center < centerOf(i); i--) to = i;
    }
    if (to !== d.to) {
      d.to = to;
      applyShifts(d);
    }
  };

  const autoScrollTick = (now: number) => {
    frame.current = null;
    const d = drag.current;
    if (!d || d.settling) return;
    // Time-based so the speed doesn't depend on the display's frame rate.
    const elapsed = Math.min(100, lastTick.current == null ? 16 : now - lastTick.current);
    lastTick.current = now;
    const scroll = latest.current.scrollAdapter;
    if (scroll && d.viewport && d.pointerY != null) {
      const { top, height } = d.viewport;
      const edge = Math.min(AUTO_SCROLL_EDGE, height / 4);
      let speed = 0;
      if (d.pointerY < top + edge) {
        speed = -AUTO_SCROLL_MAX_SPEED * Math.min(1, (top + edge - d.pointerY) / edge);
      } else if (d.pointerY > top + height - edge) {
        speed = AUTO_SCROLL_MAX_SPEED * Math.min(1, (d.pointerY - (top + height - edge)) / edge);
      }
      if (speed !== 0) {
        const current = scroll.getOffset();
        const next = Math.max(0, Math.min(scroll.getMaxOffset(), current + (speed * elapsed) / 1000));
        if (next !== current) scroll.scrollTo(next);
      }
    }
    // Runs every frame so wheel scrolling during a drag is also followed.
    updatePosition();
    frame.current = requestAnimationFrame(autoScrollTick);
  };

  const beginDrag = (key: string): boolean => {
    const { data: items, keyExtractor: getKey, getGroup: groupOf, isDragDisabled: disabled, scrollAdapter: scroll } = latest.current;
    const from = items.findIndex(item => getKey(item) === key);
    if (from < 0 || disabled?.(items[from])) return false;

    const keys = items.map(getKey);
    const rowHeights = keys.map(k => heights.current.get(k) ?? 0);
    const tops: number[] = [];
    rowHeights.reduce((top, h, i) => {
      tops[i] = top;
      return top + h;
    }, 0);

    let min = 0;
    let max = items.length - 1;
    if (groupOf) {
      min = from;
      max = from;
      const group = groupOf(items[from]);
      while (min > 0 && groupOf(items[min - 1]) === group) min--;
      while (max < items.length - 1 && groupOf(items[max + 1]) === group) max++;
    }

    drag.current = {
      key,
      keys,
      tops,
      heights: rowHeights,
      from,
      to: from,
      min,
      max,
      startScroll: scroll?.getOffset() ?? 0,
      dy: 0,
      pointerY: null,
      viewport: null,
      granted: false,
      settling: false,
    };
    dragY.setValue(0);
    setActiveKey(key);
    scroll?.setDragging(true);
    scroll?.measureViewport((top, height) => {
      if (drag.current?.key === key) drag.current.viewport = { top, height };
    });
    stopAutoScroll();
    frame.current = requestAnimationFrame(autoScrollTick);
    return true;
  };

  const endDrag = (cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.settling) return;
    stopAutoScroll();
    d.settling = true;
    if (IS_WEB && d.granted) suppressNextClick();
    if (cancelled && d.to !== d.from) {
      d.to = d.from;
      applyShifts(d);
    }
    const { from, to } = d;
    let finalOffset = 0;
    if (to > from) finalOffset = d.tops[to] + d.heights[to] - d.heights[from] - d.tops[from];
    else if (to < from) finalOffset = d.tops[to] - d.tops[from];

    Animated.timing(dragY, {
      toValue: finalOffset,
      duration: SETTLE_DURATION,
      useNativeDriver: false,
    }).start(() => {
      if (drag.current !== d) return;
      if (to === from) {
        resetDrag();
        return;
      }
      // Keep the visual state until the parent renders the new order (see
      // the layout effect below), so the rows don't flash back first.
      pendingReset.current = true;
      resetFallback.current = setTimeout(() => {
        if (pendingReset.current) resetDrag();
      }, 1000);
      latest.current.onReorder(from, to);
    });
  };

  controller.current = {
    pointerDown: type => {
      pointerType.current = type || 'mouse';
    },
    // A press started somewhere in the list (called before rowPressStart).
    pressStart: point => {
      pressedKey.current = null;
      pressPoint.current = point;
      cancelLongPress();
    },
    // ...on this row. The drag always moves the row the press started on, even
    // if the pointer is over another row by the time the gesture is recognized.
    rowPressStart: key => {
      if (drag.current) return;
      const { data: items, keyExtractor: getKey, isDragDisabled: disabled } = latest.current;
      const item = items.find(i => getKey(i) === key);
      if (!item || disabled?.(item)) return;
      pressedKey.current = key;
      if (IS_WEB && pointerType.current === 'mouse') return;
      longPress.current = {
        key,
        timer: setTimeout(() => {
          longPress.current = null;
          beginDrag(key);
        }, LONG_PRESS_MS),
      };
    },
    shouldCaptureMove: point => {
      const d = drag.current;
      if (d) return !d.granted && !d.settling;
      const distance = Math.hypot(point.x - pressPoint.current.x, point.y - pressPoint.current.y);
      if (IS_WEB && pointerType.current === 'mouse') {
        if (distance < MOUSE_DRAG_THRESHOLD || pressedKey.current == null) return false;
        return beginDrag(pressedKey.current);
      }
      // Touch moved before the long press fired: it's a scroll, not a drag.
      if (distance > TOUCH_SLOP) cancelLongPress();
      return false;
    },
    grant: () => {
      if (drag.current) drag.current.granted = true;
    },
    reject: () => {
      // The current responder (e.g. a text input) refused to give up the gesture.
      const d = drag.current;
      if (d && !d.granted) resetDrag();
    },
    move: point => {
      const d = drag.current;
      if (!d || d.settling) return;
      d.dy = point.y - pressPoint.current.y;
      d.pointerY = point.y;
      updatePosition();
    },
    release: () => endDrag(false),
    terminate: () => endDrag(true),
    touchEnd: () => {
      cancelLongPress();
      // Lifted by a long press but released before moving: nothing to drop.
      const d = drag.current;
      if (d && !d.granted && !d.settling) resetDrag();
    },
    setHeight: (key, height) => {
      heights.current.set(key, height);
    },
  };

  useLayoutEffect(() => {
    // The parent rendered a new order: drop the drag offsets in the same frame.
    if (pendingReset.current) {
      resetDrag();
    } else if (drag.current) {
      // The list changed under an ongoing drag (e.g. a refresh): cancel it.
      resetDrag();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderSignature]);

  useLayoutEffect(
    () => () => {
      stopAutoScroll();
      cancelLongPress();
      if (resetFallback.current) clearTimeout(resetFallback.current);
      if (drag.current) latest.current.scrollAdapter?.setDragging(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // One responder for the whole list: whichever row the pointer is over when
  // the gesture is recognized, the drag belongs to the row the press began on.
  const responderProps = useMemo(
    () => ({
      // Never claim the touch up front, so taps still reach the item's buttons;
      // these hooks only observe the gesture until a drag actually starts.
      onStartShouldSetResponderCapture: (e: GestureResponderEvent) => {
        controller.current.pressStart(pagePoint(e));
        return false;
      },
      onMoveShouldSetResponderCapture: (e: GestureResponderEvent) =>
        controller.current.shouldCaptureMove(pagePoint(e)),
      onResponderGrant: (e: GestureResponderEvent) => {
        controller.current.grant();
        controller.current.move(pagePoint(e));
        return true; // native: keep scroll views from taking over the touch
      },
      onResponderReject: () => controller.current.reject(),
      onResponderMove: (e: GestureResponderEvent) => controller.current.move(pagePoint(e)),
      onResponderRelease: () => controller.current.release(),
      onResponderTerminate: () => controller.current.terminate(),
      // Don't let a scroll view (or the auto-scroll's own scroll events on web) steal the drag.
      onResponderTerminationRequest: () => false,
      ...(IS_WEB
        ? {
            onPointerDown: (e: { nativeEvent: { pointerType?: string } }) =>
              controller.current.pointerDown(e.nativeEvent.pointerType ?? 'mouse'),
          }
        : {}),
    }),
    []
  );

  return (
    <View
      style={style}
      {...responderProps}
      onTouchEnd={() => controller.current.touchEnd()}
      onTouchCancel={() => controller.current.touchEnd()}
    >
      {data.map((item, index) => {
        const key = keyExtractor(item);
        return (
          <ReorderableRow
            key={key}
            rowKey={key}
            controller={controller}
            isActive={activeKey === key}
            translateY={activeKey === key ? dragY : getShift(key)}
          >
            {renderItem(item, index)}
          </ReorderableRow>
        );
      })}
    </View>
  );
}

type ReorderableRowProps = {
  rowKey: string;
  controller: React.RefObject<Controller>;
  isActive: boolean;
  translateY: Animated.Value;
  children: React.ReactNode;
};

function ReorderableRow({ rowKey, controller, isActive, translateY, children }: ReorderableRowProps) {
  return (
    <Animated.View
      // Runs after the list's own capture handler; only records where the press began.
      onStartShouldSetResponderCapture={() => {
        controller.current.rowPressStart(rowKey);
        return false;
      }}
      onLayout={(e: LayoutChangeEvent) => controller.current.setHeight(rowKey, e.nativeEvent.layout.height)}
      style={[
        styles.row,
        {
          zIndex: isActive ? 100 : 0,
          transform: [{ translateY }, { scale: isActive ? 1.03 : 1 }],
        },
        isActive && styles.activeRow,
      ]}
    >
      {children}
    </Animated.View>
  );
}

const styles = {
  row: {
    ...(IS_WEB ? { userSelect: 'none' } : {}),
  } as ViewStyle,
  activeRow: {
    opacity: 0.92,
    elevation: 12,
    ...(IS_WEB ? { cursor: 'grabbing' } : {}),
  } as ViewStyle,
};
