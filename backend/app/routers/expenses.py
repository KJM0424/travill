"""결제 직접 추가·수정·삭제와 참여 표시."""

from fastapi import APIRouter, Response

from app import service
from app.auth import require_admin
from app.routers.deps import AccessDep
from app.schemas import ExpenseCreate, ExpensePatch, JoinedBody, TripView

router = APIRouter()


@router.post("/trips/{trip_id}/expenses", status_code=201, response_model=TripView)
def add_expense(body: ExpenseCreate, access: AccessDep) -> TripView:
    """결제를 직접 추가한다."""
    require_admin(access.role)
    service.add_expense(access.repo, access.state, body)
    return service.build_view(access.state, access.role, access.my_member_id)


@router.patch("/trips/{trip_id}/expenses/{expense_id}", response_model=TripView)
def update_expense(expense_id: str, body: ExpensePatch, access: AccessDep) -> TripView:
    """준 필드만 바꾼다."""
    require_admin(access.role)
    service.update_expense(access.repo, access.state, expense_id, body)
    return service.build_view(access.state, access.role, access.my_member_id)


@router.delete("/trips/{trip_id}/expenses/{expense_id}", status_code=204)
def delete_expense(expense_id: str, access: AccessDep) -> Response:
    """결제를 지운다."""
    require_admin(access.role)
    service.delete_expense(access.repo, access.state, expense_id)
    return Response(status_code=204)


@router.put("/trips/{trip_id}/expenses/{expense_id}/participants/{member_id}", response_model=TripView)
def set_participant(expense_id: str, member_id: str, body: JoinedBody, access: AccessDep) -> TripView:
    """참여 표시. 친구도 할 수 있다."""
    service.set_participant(access.repo, access.state, expense_id, member_id, body.joined)
    return service.build_view(access.state, access.role, access.my_member_id)
