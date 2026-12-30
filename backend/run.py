import uvicorn
import logging

if __name__ == "__main__":

    

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",  # 모든 네트워크 인터페이스에서 접속 허용
        port=8000,
        workers=1
    )


    # uvicorn app.main:app --host 0.0.0.0 --port 8000 --log-level info