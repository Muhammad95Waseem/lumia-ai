"""Step modules register themselves with `app.jobs.step` when imported. A module another agent has not delivered
yet is skipped (Contract 5.3); any other import error is raised."""

from app.deps import import_optional

STEP_MODULES = ("topic_match", "maintenance", "courses", "insights")

for _name in STEP_MODULES:
    import_optional(f"{__name__}.{_name}")
