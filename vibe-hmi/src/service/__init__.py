"""
后台服务层：Electron 版上位机里 Python 后台对界面提供的能力。

- rpc.py     通信层：标准输入输出上的 JSON-RPC，请求 / 响应 / 事件
- poller.py  轮询：按固定间隔读设备的采样参数并写历史库
- api.py     界面可以调用的方法，按页面分组

这一层不依赖 Qt；业务代码在 protocol/ serial/ ai/ history_db.py store.py 里。
"""
