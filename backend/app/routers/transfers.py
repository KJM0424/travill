"""송금 완료 표시."""

from fastapi import APIRouter, BackgroundTasks

from app import accounts_service as accounts
from app import service
from app.routers.deps import AccessDep
from app.schemas import SentBody, TripView

router = APIRouter()


@router.post("/trips/{trip_id}/transfers/{transfer_id}/sent", response_model=TripView)
def mark_sent(transfer_id: str, body: SentBody, access: AccessDep, background: BackgroundTasks) -> TripView:
    """송금 완료를 표시하거나 지운다. 친구도 할 수 있다. 새로 보냄으로 바뀌면 알림을 만든다."""
    before = next((t.sent_at for t in access.state.transfers if t.id == transfer_id), None)
    service.set_sent(access.repo, access.state, transfer_id, body.sent)
    if body.sent and before is None:
        actor = access.user.id if access.user else None
        background.add_task(
            accounts.deliver, access.repo, accounts.sent_notifications(access.state, transfer_id, actor)
        )
    return service.build_view(access.state, access.role, access.my_member_id)
