"""
串口管理器的 Qt 信号转发器（仅旧版 PySide6 界面使用）

串口管理器本身不依赖 Qt：它的事件是普通回调，回调在触发它的线程里执行，
而串口数据是在后台读线程里触发的。界面控件只能在主线程操作，
所以这里把事件转成 Qt 信号——信号从后台线程发出时，Qt 会把调用排队投递到接收者所在的主线程。

Electron 版的 Python 后台不经过这里，直接订阅串口管理器的回调。

用法（旧界面）：
    from ..qt_bridge import serial_events
    serial_events.data_received.connect(self._on_serial_data)
"""
from PySide6.QtCore import QObject, Signal

from .serial.serial_manager import serial_manager


class SerialEvents(QObject):
    data_received = Signal(bytes)
    connection_changed = Signal(bool)


serial_events = SerialEvents()
serial_manager.data_received.connect(serial_events.data_received.emit)
serial_manager.connection_changed.connect(serial_events.connection_changed.emit)
