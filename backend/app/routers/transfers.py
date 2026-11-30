"""송금 완료 표시."""

from fastapi import APIRouter

from app import service
from app.routers.deps import AccessDep
from app.schemas import SentBody, TripView

router = APIRouter()


@router.post("/trips/{trip_id}/transfers/{transfer_id}/sent", response_model=TripView)
def mark_sent(transfer_id: str, body: SentBody, access: AccessDep) -> TripView:
    """송금 완료를 표시하거나 지운다. 친구도 할 수 있다."""
    service.set_sent(access.repo, access.state, transfer_id, body.sent)
    return service.build_view(access.reload(), access.role)
