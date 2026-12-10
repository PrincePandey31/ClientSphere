from datetime import datetime, timezone, timedelta
from time import perf_counter
from uuid import uuid4
from app.sales_analytics import Snapshot, calculate

now = datetime.now(timezone.utc)
pipeline, stage = uuid4(), uuid4()
rows = [dict(id=uuid4(), pipelineId=pipeline, stageId=stage, kind="OPEN", probability=40, amount="1000.00", currency="INR", createdAt=now-timedelta(days=1), expectedCloseAt=now+timedelta(days=2), closedAt=None) for _ in range(2000)]
started = perf_counter()
report = calculate(Snapshot(asOf=now, opportunities=rows, leads=[]))
assert report.currencies[0].weightedOpenValue == "800000.00"
print(f"2000 synthetic opportunities: correct total; validation + calculation {(perf_counter()-started)*1000:.2f} ms")
