class AppError(Exception):
    """An error the interface knows how to explain. `code` is translated there."""

    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.code = code
        self.status = status
