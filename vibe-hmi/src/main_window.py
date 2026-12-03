"""
主窗口

布局：QMainWindow 原生标题栏 + 原生菜单栏 + central widget（工具栏+工作区）+ 原生状态栏。

 grill-me 共识：去掉 HTML 原型的"桌面窗口模拟"层（desktop-window/假标题栏/边框圆角），
 改用系统原生标题栏/菜单栏/状态栏，避免"窗口套窗口"的视觉。
"""
from PySide6.QtWidgets import (
    QMainWindow, QWidget, QFrame, QHBoxLayout, QVBoxLayout,
    QLabel, QPushButton, QComboBox, QSizePolicy,
)
from PySide6.QtCore import Qt, QTimer
from . import dialogs, theme
from .store import store
from .page_registry import PAGES, get_page
from .sidebar import Sidebar
from .main_area import MainArea
from .serial.serial_manager import serial_manager
from .qt_bridge import serial_events
from .pages.placeholder import PlaceholderPage
from .pages.params_page import ParamsPage
from .pages.monitor_page import MonitorPage
from .pages.serial_page import SerialPage
from .pages.overview_page import OverviewPage
from .pages.alarms_page import AlarmsPage
from .pages.status_policy_page import StatusPolicyPage
from .pages.settings_page import SettingsPage
from .pages.device_page import DevicePage
from .pages.history_page import HistoryPage
from .pages.gw_config_page import GwConfigPage
from .pages.model_config_page import ModelConfigPage
from .pages.ai_assistant_page import AIAssistantPage


class MainWindow(QMainWindow):
    """上位机主窗口"""

    def __init__(self):
        super().__init__()
        self.setWindowTitle("multi-protocol-hmi")
        self.resize(1220, 760)
        self.setMinimumSize(900, 560)
        self._build_menu()
        self._build_statusbar()
        self._build_central()
        self._sync_monitor_tag()  # 启动时同步侧边栏"实时监控"标签
        self._sync_alarms_tag()   # 启动时同步侧边栏"报警记录"标签
        self._sync_device_tags()  # 启动时同步"设备总览"+"设备管理"标签
        # 串口连接标签初始为"未连接"
        self.sidebar.update_tag("serial", "未连接", "warn")
        self._sync_ai_status()  # 启动时同步 AI 状态
        # 启动后延迟清理过期历史数据（避免 VACUUM 阻塞启动）
        from PySide6.QtCore import QTimer
        QTimer.singleShot(3000, self._purge_expired_history)

    def _purge_expired_history(self):
        """按保留天数策略清理过期历史数据 + 报警记录（启动 3 秒后执行一次）。

        从 config/policy.json 读 history_retention_days，历史数据和报警共用同一策略，
        超期的记录删除并 VACUUM 压缩。retention <= 0 表示永久保留，跳过。
        """
        try:
            from .history_db import purge_expired, purge_expired_alarms
            days = int(store.policy.get("history_retention_days", 90))
            deleted_history = purge_expired(days)
            deleted_alarms = purge_expired_alarms(days)
            total = deleted_history + deleted_alarms
            if total > 0:
                self.statusBar().showMessage(
                    f"已自动清理 {total} 条过期数据（历史{deleted_history}/报警{deleted_alarms}，保留 {days} 天）",
                    5000,
                )
                # 报警有清理则同步刷新内存（侧边栏未确认数等）
                if deleted_alarms > 0:
                    store.reload_alarms()
        except Exception:
            # 清理失败不影响主程序运行
            pass

    def _sync_ai_status(self):
        """同步状态栏 + 侧边栏 AI 配置状态"""
        active = store.active_model_config()
        if active:
            model_name = active.get("model", "")
            self.lbl_ai.setText(f"AI: {active['provider']}")
            self.lbl_ai.setObjectName("stat-ok")
            self.sidebar.update_tag("modelConfig", model_name, "ok")
        else:
            self.lbl_ai.setText("AI 未配置")
            self.lbl_ai.setObjectName("stat-warn")
            self.sidebar.update_tag("modelConfig", "未配置", "warn")
        self.lbl_ai.style().polish(self.lbl_ai)

    def _sync_monitor_tag(self):
        """同步侧边栏"实时监控"标签为当前设备采样参数数量"""
        count = len(store.sample_params())
        self.sidebar.update_tag("monitor", f"{count} 点", "ok" if count > 0 else "warn")

    def _sync_device_tags(self):
        """同步"设备总览"+"设备管理"标签为设备总数"""
        count = len(store.devices)
        self.sidebar.update_tag("overview", f"{count}", "ok" if count > 0 else "warn")
        self.sidebar.update_tag("deviceManage", f"{count} 台", "ok" if count > 0 else "warn")

    def _on_devices_changed(self):
        """设备列表变化 → 刷新参数页/监控页的设备下拉框 + 侧边栏标签"""
        # 刷新"设备总览"+"设备管理"侧边栏标签
        self._sync_device_tags()
        # 刷新参数页设备下拉框
        pp = getattr(self, "main_area", None)
        if pp:
            params_page = pp._pages.get("params")
            if params_page and hasattr(params_page, "_refresh_device_combo"):
                params_page._refresh_device_combo()
            # 监控页设备下拉框刷新
            monitor_page = pp._pages.get("monitor")
            if monitor_page and hasattr(monitor_page, "_refresh_device_combo"):
                monitor_page._refresh_device_combo()

    def _on_slave_id_changed(self, device_id: str, new_slave_id: int):
        """国网配置页改址成功 → 刷新设备总览 + 设备管理表格 + sidebar 计数

        复用 _sync_device_tags() 保证 sidebar "N 台" 同步；调用两页的
        私有方法重建表格（device_page 已有 _refresh_table，overview_page
        新增 refresh_device_table）。
        """
        self._sync_device_tags()
        op = getattr(self, "overview_page", None)
        if op and hasattr(op, "refresh_device_table"):
            op.refresh_device_table()
        dp = getattr(self, "device_page", None)
        if dp and hasattr(dp, "_refresh_table"):
            dp._refresh_table()

    def _sync_alarms_tag(self):
        """同步侧边栏"报警记录"标签为未确认报警数"""
        count = store.unack_count()
        if count > 0:
            self.sidebar.update_tag("alarms", f"{count}", "warn")
        else:
            self.sidebar.update_tag("alarms", "0", "ok")

    def _refresh_overview(self):
        """刷新设备总览页的动态数值"""
        op = getattr(self, "overview_page", None)
        if op:
            op.refresh()

    def _build_menu(self):
        """原生菜单栏：文件/连接/设备/数据/工具/帮助"""
        menubar = self.menuBar()
        for name in ["文件", "连接", "设备", "数据", "工具", "帮助"]:
            menubar.addMenu(name)

    def _build_central(self):
        """central widget：工具栏（上）+ 工作区（下，弹性）"""
        central = QWidget()
        self.setCentralWidget(central)

        layout = QVBoxLayout(central)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        # 工具栏（固定高度，不拉伸）
        layout.addWidget(self._build_toolbar())
        # 工作区（弹性拉伸）
        layout.addWidget(self._build_workspace(), 1)

    def _build_toolbar(self):
        """工具栏：两行（控件行 + 状态行）

        串口配置下拉框接真实枚举 + 连接/断开/刷新按钮接 serial_manager。
        """
        toolbar = QFrame()
        toolbar.setObjectName("toolbar")
        tlayout = QVBoxLayout(toolbar)
        tlayout.setContentsMargins(10, 8, 10, 8)
        tlayout.setSpacing(6)

        # --- 控件行 ---
        controls = QHBoxLayout()
        controls.setSpacing(8)

        # 串口下拉（枚举真实端口）
        ports = serial_manager.refresh_ports() or ["COM3", "COM4"]
        self._combo_port = self._make_tool_combo("串口", ports)
        controls.addWidget(self._combo_port["group"])
        self._combo_baud = self._make_tool_combo("波特率", ["115200", "57600", "9600", "4800", "2400"])
        self._combo_baud["combo"].setCurrentText("9600")  # 默认 9600
        controls.addWidget(self._combo_baud["group"])
        self._combo_data = self._make_tool_combo("数据位", ["8 bit", "7 bit", "6 bit", "5 bit"])
        controls.addWidget(self._combo_data["group"])
        self._combo_parity = self._make_tool_combo("校验位", ["None", "Even", "Odd"])
        controls.addWidget(self._combo_parity["group"])
        self._combo_stop = self._make_tool_combo("停止位", ["1 bit", "1.5 bit", "2 bit"])
        controls.addWidget(self._combo_stop["group"])

        self.btn_connect = QPushButton("连接")
        self.btn_connect.clicked.connect(self._on_connect_clicked)
        self.btn_refresh = QPushButton("刷新串口")
        self.btn_refresh.setProperty("variant", "secondary")
        self.btn_refresh.clicked.connect(self._on_refresh_ports)
        controls.addWidget(self.btn_connect)
        controls.addWidget(self.btn_refresh)
        controls.addStretch()
        tlayout.addLayout(controls)

        # --- 状态行 ---
        stats = QHBoxLayout()
        stats.setSpacing(12)

        self.lbl_conn = QLabel("未连接")
        self.lbl_conn.setObjectName("stat-warn")
        self.lbl_rx = QLabel("RX 0 B")
        self.lbl_tx = QLabel("TX 0 B")
        self.lbl_crc = QLabel("CRC 0")
        self.lbl_ai = QLabel("AI 未配置")
        self.lbl_ai.setObjectName("stat-warn")

        for lbl in [self.lbl_conn, self.lbl_rx, self.lbl_tx, self.lbl_crc, self.lbl_ai]:
            stats.addWidget(lbl)
        stats.addStretch()
        tlayout.addLayout(stats)

        # 串口状态变化联动（经 Qt 信号转发器：串口管理器本身不依赖 Qt）
        serial_events.connection_changed.connect(self._on_connection_changed)

        # 统计刷新定时器
        self._stats_timer = QTimer()
        self._stats_timer.timeout.connect(self._update_stats)
        self._stats_timer.start(1000)

        return toolbar

    def _make_tool_combo(self, label_text, items):
        """工具栏的一个 label + 下拉组合，返回 {group, combo}"""
        group = QFrame()
        layout = QHBoxLayout(group)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(6)

        label = QLabel(label_text)
        label.setObjectName("tool-label")
        combo = QComboBox()
        combo.addItems(items)
        # 宽度自适应内容：刷新后内容变长（如 COM3→COM65）会自动撑开
        # AdjustToContents 让下拉框跟随最长项调整；MinimumContentsLength 保底不缩太窄
        combo.setSizeAdjustPolicy(QComboBox.SizeAdjustPolicy.AdjustToContents)
        combo.setMinimumContentsLength(6)  # 保底容纳 "COM65" 等 5-6 字符
        combo.setMinimumWidth(80)

        layout.addWidget(label)
        layout.addWidget(combo)
        group.setSizePolicy(QSizePolicy.Policy.Fixed, QSizePolicy.Policy.Fixed)
        return {"group": group, "combo": combo}

    # ===== 串口连接操作 =====

    def _on_connect_clicked(self):
        """连接/断开按钮"""
        if serial_manager.is_connected:
            serial_manager.disconnect()
        else:
            port = self._combo_port["combo"].currentText()
            baud = int(self._combo_baud["combo"].currentText())
            data_bits = int(self._combo_data["combo"].currentText().split()[0])
            parity_map = {"None": "N", "Even": "E", "Odd": "O"}
            parity = parity_map.get(self._combo_parity["combo"].currentText(), "N")
            stop_map = {"1 bit": 1, "1.5 bit": 1.5, "2 bit": 2}
            stopbits = stop_map.get(self._combo_stop["combo"].currentText(), 1)
            ok = serial_manager.connect(port, baud, data_bits, parity, stopbits)
            if not ok:
                # 严格模式：连接失败（串口被占用/不存在等），提示用户
                dialogs.error(self, "连接失败", serial_manager.last_error or f"无法连接 {port}。")

    def _on_refresh_ports(self):
        """刷新串口列表"""
        ports = serial_manager.refresh_ports()
        combo = self._combo_port["combo"]
        current = combo.currentText()
        combo.clear()
        combo.addItems(ports if ports else ["COM3", "COM4"])
        if current in ports:
            combo.setCurrentText(current)

    def _on_connection_changed(self, connected: bool):
        """串口连接状态变化 → 更新按钮文字 + 状态行 + store"""
        if connected:
            port_name = self._combo_port['combo'].currentText()
            self.btn_connect.setText("断开")
            self.lbl_conn.setText(f"{port_name} 已连接")
            self.lbl_conn.setObjectName("stat-ok")
            store.connection_state = "connected"
            store.current_port = port_name
        else:
            self.btn_connect.setText("连接")
            self.lbl_conn.setText("未连接")
            self.lbl_conn.setObjectName("stat-warn")
            store.connection_state = "disconnected"
            store.current_port = ""
        # 刷新样式（objectName 变化需要 polish）
        self.lbl_conn.style().polish(self.lbl_conn)
        # 同步侧边栏"串口连接"标签
        if connected:
            self.sidebar.update_tag("serial", port_name, "ok")
        else:
            self.sidebar.update_tag("serial", "未连接", "warn")
        # 同步设备总览页的连接状态 metric
        self._refresh_overview()

    def _update_stats(self):
        """定时刷新状态行 RX/TX/CRC/丢包率 统计。

        丢包率用本次连接的失败次数 / 请求次数（tx_failures / tx_frames）：
        新建连接清零，连接期间单调累计，不因后续成功收发而回退。
        """
        stats = serial_manager.get_stats()
        self.lbl_rx.setText(f'RX {stats["rx_bytes"]:,} B')
        self.lbl_tx.setText(f'TX {stats["tx_bytes"]:,} B')
        # 丢包率：本次连接失败次数 / 请求次数（timeout + crc_error 计入失败）
        tx_frames = stats["tx_frames"]
        failures = stats["tx_failures"]
        loss_rate = f"{failures / tx_frames * 100:.1f}%" if tx_frames > 0 else "0%"
        self.lbl_crc.setText(f'CRC {stats["crc_errors"]} | 丢包 {loss_rate}')

    def _build_workspace(self):
        """工作区：侧边栏 + 主区（含页面路由）"""
        ws = QFrame()
        ws.setObjectName("workspace")
        lay = QHBoxLayout(ws)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(0)

        # 侧边栏
        self.sidebar = Sidebar()
        self.sidebar.page_clicked.connect(self.show_page)
        lay.addWidget(self.sidebar)

        # 主区（tabs + 内容）
        self.main_area = MainArea()
        self.main_area.page_clicked.connect(self.show_page)
        lay.addWidget(self.main_area, 1)

        # 注册所有页面
        # 已实现的页面用真实 widget，其余用占位
        ticket_map = {
            "overview": "票07", "serial": "票06", "monitor": "票05",
            "statusPolicy": "票07", "alarms": "票07",
            "history": "票08", "settings": "票07", "aiAssistant": "票09",
            "modelConfig": "票09",
        }
        for page in PAGES:
            if page.page_id == "params":
                widget = ParamsPage()
                # 表单 dirty 状态 → 同步侧边栏标签
                widget.dirty_changed.connect(
                    lambda dirty: self.sidebar.update_tag(
                        "params",
                        "未保存" if dirty else "已同步",
                        "warn" if dirty else "ok",
                    )
                )
                # 参数表保存/删除后 → 刷新监控页（采样参数增删联动）
                widget.dirty_changed.connect(self._on_params_maybe_changed)
            elif page.page_id == "monitor":
                widget = MonitorPage()
            elif page.page_id == "serial":
                widget = SerialPage()
                self.serial_page = widget
            elif page.page_id == "overview":
                widget = OverviewPage()
                self.overview_page = widget
                # 快捷卡点击 → 跳转对应页面
                widget.page_clicked.connect(self.show_page)
            elif page.page_id == "deviceManage":
                widget = DevicePage()
                self.device_page = widget
                # 设备列表变化 → 刷新参数页/监控页的设备下拉框
                widget.devices_changed.connect(self._on_devices_changed)
            elif page.page_id == "alarms":
                widget = AlarmsPage()
                # 报警确认后 → 联动侧边栏标签 + 设备总览
                widget.alarms_changed.connect(self._sync_alarms_tag)
                widget.alarms_changed.connect(self._refresh_overview)
            elif page.page_id == "statusPolicy":
                widget = StatusPolicyPage()
            elif page.page_id == "gwConfig":
                widget = GwConfigPage()
                # 表单状态 → 同步侧边栏标签（"已同步"/"未同步"）
                widget.state_changed.connect(
                    lambda synced: self.sidebar.update_tag(
                        "gwConfig",
                        "已同步" if synced else "未同步",
                        "ok" if synced else "warn",
                    )
                )
                # 从机地址变化 → 刷新设备总览 + 设备管理表格 + sidebar 计数
                widget.slave_id_changed.connect(self._on_slave_id_changed)
            elif page.page_id == "settings":
                widget = SettingsPage()
            elif page.page_id == "history":
                widget = HistoryPage()
            elif page.page_id == "modelConfig":
                widget = ModelConfigPage()
                widget.config_changed.connect(self._sync_ai_status)
            elif page.page_id == "aiAssistant":
                widget = AIAssistantPage()
            else:
                widget = PlaceholderPage(page.name, ticket_map.get(page.page_id, ""))
            self.main_area.add_page(page.page_id, widget)
            if page.page_id == "monitor":
                self.monitor_page = widget

        # 默认显示首页
        self.show_page("overview")
        return ws

    def show_page(self, page_id: str):
        """路由：切换页面，联动侧边栏 active、tabs、状态栏"""
        meta = get_page(page_id)
        if not meta:
            return
        self.sidebar.set_active_page(page_id)
        self.main_area.show_page(page_id)
        # 状态栏当前页
        self.lbl_current_page.setText(meta.name)
        self._current_page_id = page_id

    def _on_params_maybe_changed(self, dirty: bool):
        """参数表 dirty 变为 False（保存/删除完成）时刷新监控页

        只在 dirty→False 的边沿触发（即真正的写盘动作），
        避免用户在表单里输入时频繁重建。
        """
        if dirty:
            return
        mp = getattr(self, "monitor_page", None)
        if mp:
            mp.refresh_params()
        self._sync_monitor_tag()

    def _build_statusbar(self):
        """原生状态栏"""
        sb = self.statusBar()
        sb.setObjectName("statusbar")
        left = QLabel("保存路径：./save | 配置：config.example.json | 当前用户：工程师")
        self.lbl_current_page = QLabel("首页/总览")
        self.lbl_datetime = QLabel()
        self.lbl_datetime.setStyleSheet(f"color: {theme.HEX['MUTED']};")
        sb.addWidget(left)
        sb.addPermanentWidget(self.lbl_current_page)
        sb.addPermanentWidget(self.lbl_datetime)
        # 日期时间定时刷新
        from datetime import datetime
        self._dt_timer = QTimer()
        self._dt_timer.timeout.connect(lambda: self.lbl_datetime.setText(
            datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        ))
        self._dt_timer.start(1000)
        self.lbl_datetime.setText(datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
