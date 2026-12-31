-- 1층 출입·화재 테이블. 서버가 시작할 때 없는 테이블만 만든다.
CREATE TABLE IF NOT EXISTS floor1_card (
    uid        VARCHAR(20)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY COMMENT 'RFID 카드 번호',
    name       VARCHAR(40)  NOT NULL COMMENT '사용자 이름',
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '승인 시각'
) CHARACTER SET utf8mb4 COMMENT '1층 출입문을 열 수 있는 카드';

CREATE TABLE IF NOT EXISTS floor1_event (
    id         BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    type       VARCHAR(40)  GENERATED ALWAYS AS (JSON_UNQUOTE(JSON_EXTRACT(payload, '$.type'))) STORED COMMENT '이벤트 종류',
    payload    JSON         NOT NULL COMMENT '화면에 전달하는 이벤트 내용',
    created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '저장 시각'
) CHARACTER SET utf8mb4 COMMENT '1층 문 동작, 카드 태그, 화재 기록';

CREATE TABLE IF NOT EXISTS floor1_setting (
    id         TINYINT      NOT NULL PRIMARY KEY CHECK (id = 1),
    threshold  SMALLINT     NOT NULL CHECK (threshold BETWEEN 1 AND 1023) COMMENT '화재 경계값',
    fire       BOOLEAN      NOT NULL COMMENT '화재 확정 여부'
) CHARACTER SET utf8mb4 COMMENT '1층 화재 설정';

CREATE TABLE IF NOT EXISTS floor1_scan (
    seq        BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    event_id   VARCHAR(64)  CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE COMMENT '처리한 태그 이벤트'
) CHARACTER SET utf8mb4 COMMENT '같은 태그의 중복 처리 방지';

INSERT IGNORE INTO floor1_setting VALUES (1, 650, 0);
