FROM python:3.12-slim
RUN pip install --no-cache-dir --only-binary=:all: numpy pandas scipy matplotlib statsmodels sympy
ENV MPLBACKEND=Agg MPLCONFIGDIR=/tmp/mpl HOME=/tmp OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
COPY sandbox.py /sandbox.py
USER 65534:65534
WORKDIR /tmp
ENTRYPOINT ["python","-I","-B","/sandbox.py"]
