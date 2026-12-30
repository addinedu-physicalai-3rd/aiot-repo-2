import { useMemo, useReducer, useState } from 'react';
import { initialRooms, updateRooms } from '../data/rooms';

// 개요와 공간별 관리가 탭을 이동해도 마지막 센서값, 장비 출력과 같은 추이를 사용한다.
export function useRooms() {
  const [state, dispatch] = useReducer(updateRooms, null, initialRooms);
  const [selected, selectRoom] = useState(state.rooms[0].id);
  const sample = useMemo(() => ({
    ...state,
    history: [...state.history, { at: state.now, rooms: state.rooms }],
  }), [state]);

  function changeRoom(action) {
    dispatch({ ...action, at: Date.now() });
  }

  return { sample, selected, selectRoom, changeRoom };
}
