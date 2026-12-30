# /// script
# dependencies = ["neuralfoil==0.3.2"]
# ///
"""Rebuild with uv run polars.py. No simulation service is needed at runtime."""
from pathlib import Path
import numpy as np
import neuralfoil as nf
import aerosandbox as asb

# Store angle sweeps per profile and Reynolds number. Angles in degrees.
# Use the same closed trailing edge as the CAD model.
codes = [
    camber + thickness
    for camber in ("00", "12", "23", "24", "25", "34", "44", "64")
    for thickness in ("09", "12", "15", "18")
]
reynolds = [30000, 50000, 80000, 125000, 200000, 315000, 500000, 800000, 1250000, 2000000]
angles = np.arange(-8, 19)
re, alpha = np.meshgrid(reynolds, angles, indexing="ij")
with Path(__file__).with_name("polars.csv").open("w") as file:
    print("naca,re,alpha,cl,cd,confidence", file=file)
    for code in codes:
        # Cosine stations and the closed trailing edge polynomial in design.ts.
        x = 0.5 * (1 - np.cos(np.linspace(0, np.pi, 151)))
        m = int(code[0]) / 100
        p = int(code[1]) / 10 or 0.5
        t = int(code[2:]) / 100
        h = 5 * t * (0.2969 * np.sqrt(x) - 0.126 * x - 0.3516 * x**2 + 0.2843 * x**3 - 0.1036 * x**4)
        scale = m / np.where(x < p, p, 1-p)**2
        y = m - scale * (x-p)**2
        theta = np.arctan(2 * scale * (p-x))
        upper = np.column_stack((x - h * np.sin(theta), y + h * np.cos(theta)))
        lower = np.column_stack((x + h * np.sin(theta), y - h * np.cos(theta)))
        foil = asb.Airfoil(name="naca" + code, coordinates=np.vstack((upper[::-1], lower[1:])))
        data = nf.get_aero_from_airfoil(
            foil, alpha=alpha.flatten(), Re=re.flatten(), n_crit=9, model_size="large"
        )
        for r, a, cl, cd, confidence in zip(
            re.flat, alpha.flat, data["CL"], data["CD"], data["analysis_confidence"], strict=True
        ):
            print(f"{code},{r},{a},{cl:.4f},{cd:.6f},{confidence:.3f}", file=file)
