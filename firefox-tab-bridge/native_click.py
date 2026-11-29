"""Send one X11 right-click inside the expected foreground Firefox window."""

import ctypes as c
import json
import re
import subprocess


def xprop(*args):
    return subprocess.check_output(
        ["/usr/bin/xprop", *args], text=True, timeout=1, stderr=subprocess.DEVNULL
    )


def xfunction(library, name, result, *arguments):
    function = getattr(library, name)
    function.restype = result
    function.argtypes = arguments
    return function


def right_click(x, y, title, consume):
    active = re.search(r"# (0x[0-9a-f]+)", xprop("-root", "_NET_ACTIVE_WINDOW"))
    if not active:
        raise ValueError("No active desktop window.")
    window_id = active.group(1)
    properties = xprop("-id", window_id, "WM_CLASS", "_NET_WM_NAME")
    window_class = next((line for line in properties.splitlines() if line.startswith("WM_CLASS")), "")
    window_title = next((line for line in properties.splitlines() if line.startswith("_NET_WM_NAME")), "")
    if not re.search(r'"firefox(?:-esr)?"', window_class, re.IGNORECASE):
        raise ValueError("Firefox is not in the foreground.")
    try:
        caption = json.loads(window_title.partition("=")[2].strip())
    except ValueError:
        raise ValueError("Could not verify the foreground Firefox title.") from None
    if caption not in (title + " — Mozilla Firefox", title + " - Mozilla Firefox"):
        raise ValueError("The expected Firefox tab is not in the foreground.")

    x11 = c.CDLL("libX11.so.6")
    xtest = c.CDLL("libXtst.so.6")
    pointer, xid = c.c_void_p, c.c_ulong
    open_display = xfunction(x11, "XOpenDisplay", pointer, c.c_char_p)
    close_display = xfunction(x11, "XCloseDisplay", c.c_int, pointer)
    focus_window = xfunction(x11, "XGetInputFocus", c.c_int, pointer, c.POINTER(xid), c.POINTER(c.c_int))
    root_window = xfunction(x11, "XDefaultRootWindow", xid, pointer)
    query_tree = xfunction(x11, "XQueryTree", c.c_int, pointer, xid, c.POINTER(xid),
                           c.POINTER(xid), c.POINTER(c.POINTER(xid)), c.POINTER(c.c_uint))
    free = xfunction(x11, "XFree", c.c_int, pointer)
    geometry = xfunction(x11, "XGetGeometry", c.c_int, pointer, xid, c.POINTER(xid),
                         c.POINTER(c.c_int), c.POINTER(c.c_int),
                         *([c.POINTER(c.c_uint)] * 4))
    translate = xfunction(x11, "XTranslateCoordinates", c.c_int, pointer, xid, xid,
                          c.c_int, c.c_int, c.POINTER(c.c_int), c.POINTER(c.c_int),
                          c.POINTER(xid))
    motion = xfunction(xtest, "XTestFakeMotionEvent", c.c_int, pointer, c.c_int, c.c_int, c.c_int, xid)
    button = xfunction(xtest, "XTestFakeButtonEvent", c.c_int, pointer, c.c_uint, c.c_int, xid)
    sync = xfunction(x11, "XSync", c.c_int, pointer, c.c_int)

    display = open_display(None)
    if not display:
        raise ValueError("The service cannot connect to the X11 desktop.")
    try:
        window = int(window_id, 16)
        desktop_root = root_window(display)

        def ancestors(current):
            while current not in (0, 1, desktop_root):
                yield current
                root, parent, count = xid(), xid(), c.c_uint()
                children = c.POINTER(xid)()
                if not query_tree(display, current, c.byref(root), c.byref(parent),
                                  c.byref(children), c.byref(count)):
                    return
                if children:
                    free(children)
                current = parent.value

        def focus_in_window():
            focused, revert = xid(), c.c_int()
            focus_window(display, c.byref(focused), c.byref(revert))
            return window in ancestors(focused.value)

        if not focus_in_window():
            raise ValueError("Firefox lost desktop focus before the click.")

        relative_x, relative_y, child = c.c_int(), c.c_int(), xid()
        if not translate(display, desktop_root, window, x, y,
                         c.byref(relative_x), c.byref(relative_y), c.byref(child)):
            raise ValueError("Could not locate the control in the Firefox window.")
        root, origin_x, origin_y = xid(), c.c_int(), c.c_int()
        width, height, border, depth = (c.c_uint() for _ in range(4))
        if not geometry(display, window, c.byref(root), c.byref(origin_x), c.byref(origin_y),
                        c.byref(width), c.byref(height), c.byref(border), c.byref(depth)):
            raise ValueError("Could not verify the Firefox window bounds.")
        if not (0 <= relative_x.value < width.value and 0 <= relative_y.value < height.value):
            raise ValueError("The target is outside the Firefox window.")
        outermost = list(ancestors(window))[-1]
        if not translate(display, desktop_root, desktop_root, x, y,
                         c.byref(relative_x), c.byref(relative_y), c.byref(child)) or child.value != outermost:
            raise ValueError("Another desktop window covers the right-click target.")
        if not focus_in_window():
            raise ValueError("Firefox lost desktop focus before the click.")
        consume()
        if not motion(display, -1, x, y, 0):
            raise ValueError("X11 could not move to the right-click target.")
        if not button(display, 3, True, 0) or not button(display, 3, False, 0):
            raise ValueError("X11 could not dispatch the right-click.")
        sync(display, False)
    finally:
        close_display(display)
