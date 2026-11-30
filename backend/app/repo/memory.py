"""메모리 저장소. 테스트와 로컬 실행에 쓴다. 재시작하면 사라진다."""

import copy
import threading
from datetime import datetime
from typing import Any

from app.repo.base import (
    ExpenseRow,
    MemberRow,
    Notification,
    Profile,
    TransferRow,
    TripRow,
    TripState,
)


class MemoryRepo:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._trips: dict[str, TripRow] = {}
        self._members: dict[str, list[MemberRow]] = {}
        self._expenses: dict[str, dict[str, ExpenseRow]] = {}
        self._transfers: dict[str, list[TransferRow]] = {}
        self._profiles: dict[str, Profile] = {}
        self._notifications: list[Notification] = []
        self._friends: set[tuple[str, str]] = set()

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

    def set_payout(self, trip_id: str, payout: dict[str, Any] | None) -> None:
        """받을 계좌와 토스 아이디."""
        with self._lock:
            self._trips[trip_id].payout = copy.deepcopy(payout)

    def member_payout_ready(self) -> bool:
        """메모리는 늘 준비돼 있다."""
        return True

    def set_member_payout(
        self, trip_id: str, member_id: str, payout: dict[str, Any] | None, is_leader: bool
    ) -> None:
        """일행의 받을 계좌. 총무 일행이면 trips.payout도 같이 바꾼다."""
        with self._lock:
            for member in self._members[trip_id]:
                if member.id == member_id:
                    member.payout = copy.deepcopy(payout)
            if is_leader:
                self._trips[trip_id].payout = copy.deepcopy(payout)

    def profile_payout(self, user_id: str) -> dict[str, Any] | None:
        """계정의 기본 받을 계좌."""
        with self._lock:
            profile = self._profiles.get(user_id)
            return copy.deepcopy(profile.payout) if profile else None

    def set_profile_payout(self, user_id: str, payout: dict[str, Any] | None) -> None:
        """계정의 기본 받을 계좌를 바꾼다."""
        with self._lock:
            if user_id in self._profiles:
                self._profiles[user_id].payout = copy.deepcopy(payout)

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

    # ---------- 계정 ----------

    def accounts_ready(self) -> bool:
        """메모리는 늘 준비돼 있다."""
        return True

    def upsert_profile(self, profile: Profile) -> None:
        """가입한 계정의 이메일과 이름."""
        with self._lock:
            self._profiles[profile.user_id] = copy.deepcopy(profile)

    def profile_by_email(self, email: str) -> Profile | None:
        """이메일로 계정 찾기."""
        with self._lock:
            found = next((p for p in self._profiles.values() if p.email == email), None)
            return copy.deepcopy(found)

    def profiles(self, user_ids: list[str]) -> list[Profile]:
        """여러 계정."""
        with self._lock:
            return [copy.deepcopy(self._profiles[i]) for i in user_ids if i in self._profiles]

    def set_trip_owner(self, trip_id: str, user_id: str) -> None:
        """여행의 주인."""
        with self._lock:
            self._trips[trip_id].owner_user_id = user_id

    def link_member(self, trip_id: str, member_id: str, user_id: str) -> None:
        """일행을 계정에 묶는다."""
        with self._lock:
            for member in self._members[trip_id]:
                if member.user_id == user_id:
                    member.user_id = None
            for member in self._members[trip_id]:
                if member.id == member_id:
                    member.user_id = user_id

    def user_trips(self, user_id: str, limit: int = 50) -> list[TripState]:
        """최근 만든 순(넣은 순서의 반대)."""
        with self._lock:
            ids = [
                tid
                for tid, trip in self._trips.items()
                if trip.owner_user_id == user_id or any(m.user_id == user_id for m in self._members[tid])
            ]
        states = [self.get_state(tid) for tid in reversed(ids)]
        return [s for s in states if s is not None][:limit]

    def add_notifications(self, items: list[Notification]) -> None:
        """알림을 넣는다."""
        with self._lock:
            self._notifications.extend(copy.deepcopy(items))

    def notifications(self, user_id: str, limit: int = 50) -> list[Notification]:
        """최근 알림."""
        with self._lock:
            mine = [n for n in self._notifications if n.user_id == user_id]
            mine.sort(key=lambda n: n.created_at, reverse=True)
            result = copy.deepcopy(mine[:limit])
            for n in result:
                trip = self._trips.get(n.trip_id or "")
                n.trip_name = trip.name if trip else None
            return result

    def mark_read(self, user_id: str, read_at: datetime) -> None:
        """안 읽은 알림을 모두 읽음으로."""
        with self._lock:
            for n in self._notifications:
                if n.user_id == user_id and n.read_at is None:
                    n.read_at = read_at

    def friends_ready(self) -> bool:
        """메모리는 늘 준비돼 있다."""
        return True

    def friend_ids(self, user_id: str) -> list[str]:
        """내 친구의 계정 id."""
        with self._lock:
            return sorted(b for a, b in self._friends if a == user_id)

    def add_friend(self, user_id: str, friend_user_id: str) -> None:
        """서로 친구로 등록한다."""
        with self._lock:
            self._friends |= {(user_id, friend_user_id), (friend_user_id, user_id)}

    def remove_friend(self, user_id: str, friend_user_id: str) -> None:
        """양쪽에서 지운다."""
        with self._lock:
            self._friends -= {(user_id, friend_user_id), (friend_user_id, user_id)}
