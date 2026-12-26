"""生成 VIP 兑换码。

用法（backend/ 下）：
    PYTHONPATH=. venv/Scripts/python.exe scripts/create_cdk.py --count 20
    PYTHONPATH=. venv/Scripts/python.exe scripts/create_cdk.py --count 5 --days 30 --note "体验群"
"""
import argparse
import asyncio
import secrets

from app.database.connection import async_session, init_db
from app.models.user import CdkCode


def _code(prefix: str) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # 去掉易混的 I/O/0/1
    part = lambda: "".join(secrets.choice(alphabet) for _ in range(4))
    return f"{prefix}-{part()}-{part()}"


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--count", type=int, default=10)
    parser.add_argument("--uses", type=int, default=1, help="每个码可兑换次数")
    parser.add_argument("--days", type=int, default=0, help="有效期天数；0 = 不过期")
    parser.add_argument("--prefix", default="RESUME")
    parser.add_argument("--note", default="")
    args = parser.parse_args()

    await init_db()
    from datetime import datetime, timedelta, timezone

    expires = (
        datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=args.days)
        if args.days > 0 else None
    )
    codes: list[str] = []
    async with async_session() as db:
        for _ in range(max(1, args.count)):
            code = _code(args.prefix.upper())
            db.add(CdkCode(
                code=code, kind="vip", max_uses=max(1, args.uses),
                expires_at=expires, note=args.note,
            ))
            codes.append(code)
        await db.commit()

    print(f"created {len(codes)} cdk(s), uses={args.uses}, expires={expires or 'never'}")
    for code in codes:
        print(code)


if __name__ == "__main__":
    asyncio.run(main())
