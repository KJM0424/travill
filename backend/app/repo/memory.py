"""메모리 저장소. 테스트와 로컬 실행에 쓴다. 재시작하면 사라진다."""

import copy
import threading
from datetime import datetime
from typing import Any

from app.repo.base import ExpenseRow, MemberRow, TransferRow, TripRow, TripState


class MemoryRepo:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._trips: dict[str, TripRow] = {}
        self._members: dict[str, list[MemberRow]] = {}
        self._expenses: dict[str, dict[str, ExpenseRow]] = {}
        self._transfers: dict[str, list[TransferRow]] = {}

    def create_trip(self, trip: TripRow, members: list[MemberRow]) -> None:
        """여행과 사람을 만든다."""
        with self._lock:
            self._trips[trip.id] = copy.deepcopy(trip)
            self._members[trip.id] = copy.deepcopy(members)
            self._expenses[trip.id] = {}
            self._transfers[trip.id] = []

    def get_state(self, trip_id: str) -> TripState | None:
        """여행 하나의 모든 행의 복사본."""
        with self._lock:
            trip = self._trips.get(trip_id)
            if trip is None:
                return None
            return copy.deepcopy(
                TripState(
                    trip=trip,
                    members=self._members[trip_id],
                    expenses=list(self._expenses[trip_id].values()),
                    transfers=self._transfers[trip_id],
                )
            )

    def add_expenses(self, expenses: list[ExpenseRow]) -> None:
        """결제와 참여자를 넣는다."""
        with self._lock:
            for expense in expenses:
                self._expenses[expense.trip_id][expense.id] = copy.deepcopy(expense)

    def update_expense(
        self, trip_id: str, expense_id: str, fields: dict[str, Any], participant_ids: list[str] | None
    ) -> None:
        """결제의 준 열만 바꾼다."""
        with self._lock:
            expense = self._expenses[trip_id][expense_id]
            for key, value in fields.items():
                setattr(expense, key, value)
            if participant_ids is not None:
                expense.participant_ids = list(participant_ids)

    def delete_expense(self, trip_id: str, expense_id: str) -> None:
        """결제를 지운다."""
        with self._lock:
            self._expenses[trip_id].pop(expense_id, None)

    def set_participant(self, expense_id: str, member_id: str, joined: bool) -> None:
        """참여자 한 명을 넣거나 뺀다."""
        with self._lock:
            for expenses in self._expenses.values():
                expense = expenses.get(expense_id)
                if expense is None:
                    continue
                ids = [i for i in expense.participant_ids if i != member_id]
                expense.participant_ids = [*ids, member_id] if joined else ids

    def finalize(self, trip_id: str, transfers: list[TransferRow]) -> None:
        """송금 행을 갈아 끼우고 확정한다."""
        with self._lock:
            self._transfers[trip_id] = copy.deepcopy(transfers)
            self._trips[trip_id].status = "finalized"

    def reopen(self, trip_id: str) -> None:
        """송금 행을 지우고 확정을 취소한다."""
        with self._lock:
            self._transfers[trip_id] = []
            self._trips[trip_id].status = "open"

    def set_share_token_hash(self, trip_id: str, share_token_hash: str) -> None:
        """친구 토큰의 해시를 바꾼다."""
        with self._lock:
            self._trips[trip_id].share_token_hash = share_token_hash

    def set_sent(self, trip_id: str, transfer_id: str, sent_at: datetime | None) -> None:
        """송금 완료 시각을 적거나 지운다."""
        with self._lock:
            for transfer in self._transfers[trip_id]:
                if transfer.id == transfer_id:
                    transfer.sent_at = sent_at
